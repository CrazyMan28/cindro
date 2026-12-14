/**
 * A fake agent-phone server for live jarvisd tests (F13): one loopback port with the hub's `/ws`
 * (answers Core's ext-100 `auth` with the hello the real hub sends) and plain HTTP for `/health`.
 * `phoneHome` is the phone.env (plus a systemd unit so Core does not start the repo's real phone
 * server) for the harness's throwaway HOME.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { rawText } from "./text";

export interface FakePhone {
  port: number;
  deviceToken: string;
  /** Frames Core wrote after its auth, parsed. */
  frames: Record<string, unknown>[];
  /** HTTP requests seen: `METHOD path`. */
  http: string[];
  /** Sends a frame to Core's socket, as the hub would. */
  push(frame: Record<string, unknown>): void;
  close(): Promise<void>;
}

export async function startFakePhone(): Promise<FakePhone> {
  const deviceToken = `device-${String(Date.now())}-f13-fake-phone-token`;
  const frames: Record<string, unknown>[] = [];
  const http: string[] = [];
  const sockets = new Set<WebSocket>();
  const server: Server = createServer((req, res) => {
    http.push(`${req.method ?? ""} ${req.url ?? ""}`);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "agent-phone", time: "2026-12-14T00:00:00Z" }));
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on("message", (raw) => {
        const f = JSON.parse(rawText(raw)) as Record<string, unknown>;
        if (f.type === "auth") {
          if (f.token !== deviceToken) {
            ws.send(JSON.stringify({ type: "error", code: "auth_failed", message: "unauthorized" }));
            return;
          }
          sockets.add(ws);
          ws.send(JSON.stringify({ type: "hello", extension: f.extension, role: "device", protocol: "agent-phone-ws-v1", supportedEvents: [] }));
          return;
        }
        frames.push(f);
      });
      ws.on("close", () => { sockets.delete(ws); });
    });
  });
  await new Promise<void>((r) => { server.listen(0, "127.0.0.1", () => { r(); }); });
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    deviceToken,
    frames,
    http,
    push: (frame) => { for (const ws of sockets) ws.send(JSON.stringify(frame)); },
    close: () =>
      new Promise<void>((r) => {
        for (const ws of sockets) ws.terminate();
        wss.close();
        server.close(() => { r(); });
      }),
  };
}

/** The HOME files that point a harness jarvisd at `phone`. */
export function phoneHome(phone: FakePhone): Record<string, string> {
  return {
    ".config/jarvis/phone.env": [
      "ADMIN_TOKEN=admin-f13-fake-phone-0123456789abcdef",
      `DEVICE_TOKEN=${phone.deviceToken}`,
      "AGENT_TOKEN=agent-f13-fake-phone-0123456789abcdef",
      `SERVER_PORT=${String(phone.port)}`,
      "",
    ].join("\n"),
    ".config/systemd/user/jarvis-phone.service": "[Service]\nWorkingDirectory=/nonexistent\n",
  };
}
