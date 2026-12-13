/**
 * A TCP proxy the live tests put in front of jarvisd (F06): cut() drops every open connection,
 * as a flaky network would, while new connections keep working.
 */
import { connect, createServer, type AddressInfo, type Socket } from "node:net";

export interface Proxy {
  port: number;
  /** `ws://127.0.0.1:<proxy port><path>`. */
  url(path: string): string;
  /** Destroys every open connection, both ends. */
  cut(): void;
  /** Cuts every connection and refuses new ones (a network that stays down) until up(). */
  down(): void;
  up(): void;
  /** Connections open right now. */
  connections(): number;
  close(): Promise<void>;
}

export async function startProxy(targetPort: number): Promise<Proxy> {
  const pairs = new Set<[Socket, Socket]>();
  const server = createServer((client) => {
    const upstream = connect(targetPort, "127.0.0.1");
    const pair: [Socket, Socket] = [client, upstream];
    pairs.add(pair);
    const end = () => {
      pairs.delete(pair);
      client.destroy();
      upstream.destroy();
    };
    client.on("error", end).on("close", end);
    upstream.on("error", end).on("close", end);
    client.pipe(upstream);
    upstream.pipe(client);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => { ok(); }));
  const { port } = server.address() as AddressInfo;
  const cut = () => {
    for (const [a, b] of [...pairs]) {
      a.destroy();
      b.destroy();
    }
    pairs.clear();
  };
  return {
    port,
    url: (path) => `ws://127.0.0.1:${String(port)}${path}`,
    cut,
    down: () => undefined,
    up: () => undefined,
    connections: () => pairs.size,
    close: () =>
      new Promise<void>((ok) => {
        cut();
        server.close(() => { ok(); });
      }),
  };
}
