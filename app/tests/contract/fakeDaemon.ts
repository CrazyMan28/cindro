/**
 * A FakeCore behind a real WebSocket server that speaks Contract A like jarvisd: `?token=` on
 * `/control/ws`, close 1008 "unauthorized" for a wrong token, `bad_request` with id 0 for a
 * malformed frame. Lets WsLink run the shared conformance suite without a daemon.
 */
import { createHash } from "node:crypto";
import { createServer, type AddressInfo, type Socket } from "node:net";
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
  /** Sends a binary message to every client (F12 frames; also what `core.pushFrame` does). */
  sendBinary(bytes: Uint8Array): void;
  /** Holds every WebSocket upgrade until the returned function is called. */
  holdOpens(): () => void;
  /**
   * Sends a close frame to every client but never ends the TCP connection, as an older
   * jarvisd does: the client's socket sits in CLOSING and never fires `close`.
   */
  stallClose(code: number, reason: string): void;
  close(): Promise<void>;
}

/** A server close frame (unmasked): opcode 8, code, reason. */
function closeFrame(code: number, reason: string): Buffer {
  const r = Buffer.from(reason, "utf8");
  return Buffer.concat([Buffer.from([0x88, 2 + r.length, code >> 8, code & 0xff]), r]);
}

const socketOf = (ws: WebSocket) => (ws as unknown as { _socket: Socket })._socket;

export async function startFakeDaemon(opts: { token: string }): Promise<FakeDaemon> {
  const core = new FakeCore();
  let held: Promise<void> | undefined;
  const wss = new WebSocketServer({
    host: "127.0.0.1",
    port: 0,
    verifyClient: (_info: unknown, done: (ok: boolean) => void) => {
      void (held ?? Promise.resolve()).then(() => { done(true); });
    },
  });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));
  const clients = new Set<WebSocket>();
  let accepted = 0;

  const send = (ws: WebSocket, frame: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(frame));
  };

  core.subscribe((e) => {
    for (const ws of clients) send(ws, { v: 1, event: e.event, data: e.data });
  });
  const sendBinary = (bytes: Uint8Array) => {
    for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(bytes, { binary: true });
  };
  core.onFrameBytes(sendBinary);
  core.onDrop(() => {
    for (const ws of clients) ws.terminate();
    clients.clear();
  });

  wss.on("connection", (ws, req) => {
    accepted++;
    const url = new URL(req.url ?? "/", "ws://127.0.0.1");
    if (url.pathname !== "/control/ws" || url.searchParams.get("token") !== opts.token || core.refusing) {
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
    sendBinary,
    holdOpens: () => {
      let release: () => void = () => undefined;
      held = new Promise<void>((r) => { release = r; });
      return () => {
        held = undefined;
        release();
      };
    },
    stallClose: (code, reason) => {
      for (const ws of clients) {
        const s = socketOf(ws);
        s.pause();
        s.write(closeFrame(code, reason));
      }
      clients.clear();
    },
    close: () =>
      new Promise<void>((r) => {
        for (const ws of wss.clients) ws.terminate();
        wss.close(() => { r(); });
      }),
  };
}

export interface StuckRefuser {
  url: string;
  /** Upgrades seen. */
  connections(): number;
  close(): Promise<void>;
}

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/**
 * What an older jarvisd does with a wrong key (ControlServer::onNewConnection before the
 * refused-socket fix): accept the upgrade, send close 1008 "unauthorized", and never end the
 * TCP connection. A browser-style client then sits in CLOSING and never fires `close`.
 */
export async function startStuckRefuser(): Promise<StuckRefuser> {
  const sockets = new Set<Socket>();
  let upgrades = 0;
  const server = createServer((s) => {
    sockets.add(s);
    let head = "";
    s.on("data", (chunk) => {
      if (head.includes("\r\n\r\n")) return;
      head += chunk.toString("latin1");
      if (!head.includes("\r\n\r\n")) return;
      const key = /^sec-websocket-key:\s*(.+)$/im.exec(head)?.[1]?.trim() ?? "";
      const accept = createHash("sha1").update(key + WS_GUID).digest("base64");
      upgrades++;
      s.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      s.write(closeFrame(1008, "unauthorized"));
    });
    s.on("error", () => undefined);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => { r(); }));
  const { port } = server.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${String(port)}/control/ws`,
    connections: () => upgrades,
    close: () =>
      new Promise<void>((r) => {
        for (const s of sockets) s.destroy();
        server.close(() => { r(); });
      }),
  };
}
