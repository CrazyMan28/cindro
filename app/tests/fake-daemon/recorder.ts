/**
 * The cassette recorder (F07): a WebSocket proxy between a link and Core. The client connects
 * with any key; the recorder connects upstream with the real one. It forwards every frame both
 * ways and keeps them; `cassette()` gives the redacted copy that may be saved.
 */
import type { AddressInfo } from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import { rawText } from "../contract/text";
import { redactFrame, type Cassette, type Frame } from "./cassette";

export interface Recorder {
  /** `ws://127.0.0.1:<port>/control/ws` */
  url: string;
  /** The redacted frames, safe to save. */
  cassette(name?: string): Cassette;
  /** The frames as they were, for in-memory comparisons only; never saved. */
  raw(): Frame[];
  close(): Promise<void>;
}

export async function startRecorder(opts: { upstream: string; token: string }): Promise<Recorder> {
  const frames: Frame[] = [];
  const secrets = new Set<string>([opts.token]);
  const pairs = new Set<{ client: WebSocket; core: WebSocket }>();
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));

  wss.on("connection", (client, req) => {
    const theirs = new URL(req.url ?? "/", "ws://x").searchParams.get("token");
    if (theirs) secrets.add(theirs);
    const core = new WebSocket(`${opts.upstream}?token=${encodeURIComponent(opts.token)}`);
    const pair = { client, core };
    pairs.add(pair);
    const queued: string[] = [];
    client.on("message", (raw) => {
      const text = rawText(raw);
      frames.push({ dir: "send", text });
      if (core.readyState === WebSocket.OPEN) core.send(text);
      else queued.push(text);
    });
    core.on("open", () => {
      for (const t of queued.splice(0)) core.send(t);
    });
    core.on("message", (raw) => {
      const text = rawText(raw);
      frames.push({ dir: "recv", text });
      if (client.readyState === WebSocket.OPEN) client.send(text);
    });
    /** One side closed: close the other the same way (an abnormal close passes on as normal). */
    const end = (to: WebSocket) => (code: number, reason: Buffer) => {
      pairs.delete(pair);
      if (to.readyState === WebSocket.OPEN || to.readyState === WebSocket.CONNECTING) {
        const c = code === 1005 || code === 1006 ? 1000 : code;
        try {
          to.close(c, reason.toString());
        } catch {
          to.terminate();
        }
      }
    };
    core.on("close", end(client));
    client.on("close", end(core));
    core.on("error", () => { client.terminate(); });
    client.on("error", () => { core.terminate(); });
  });

  const { port } = wss.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${String(port)}/control/ws`,
    cassette: (name = "recorded") => ({
      version: 1,
      name,
      frames: frames.map((f) => ({ dir: f.dir, text: redactFrame(f.text, [...secrets]) })),
    }),
    raw: () => frames.map((f) => ({ ...f })),
    close: () =>
      new Promise<void>((r) => {
        for (const p of pairs) {
          p.client.terminate();
          p.core.terminate();
        }
        wss.close(() => { r(); });
      }),
  };
}
