/** F06: a TCP proxy the live tests put in front of jarvisd to cut a socket mid-stream. */
import { createServer, connect, type AddressInfo, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { startProxy, type Proxy } from "../../contract/harness/proxy";

let echo: ReturnType<typeof createServer> | undefined;
let proxy: Proxy | undefined;
afterEach(async () => {
  await proxy?.close();
  await new Promise<void>((r) => {
    if (echo) echo.close(() => { r(); });
    else r();
  });
});

async function startEcho() {
  echo = createServer((s) => s.pipe(s));
  await new Promise<void>((r) => echo?.listen(0, "127.0.0.1", () => { r(); }));
  return (echo.address() as AddressInfo).port;
}
const open = (port: number) => new Promise<Socket>((r) => { const s = connect(port, "127.0.0.1", () => { r(s); }); });
const reply = (s: Socket, text: string) =>
  new Promise<string>((r) => { s.once("data", (b) => { r(b.toString()); }); s.write(text); });

describe("harness proxy", () => {
  it("forwards both ways", async () => {
    proxy = await startProxy(await startEcho());
    const s = await open(proxy.port);
    await expect(reply(s, "ping")).resolves.toBe("ping");
    s.destroy();
  });

  it("cut() drops every open connection but still accepts new ones", async () => {
    proxy = await startProxy(await startEcho());
    const s = await open(proxy.port);
    const closed = new Promise<void>((r) => s.once("close", () => { r(); }));
    expect(proxy.connections()).toBe(1);
    proxy.cut();
    await closed;
    const again = await open(proxy.port);
    await expect(reply(again, "back")).resolves.toBe("back");
    again.destroy();
  });

  it("down() cuts every connection and refuses new ones until up()", async () => {
    proxy = await startProxy(await startEcho());
    const s = await open(proxy.port);
    const closed = new Promise<void>((r) => s.once("close", () => { r(); }));
    proxy.down();
    await closed;
    const refused = await open(proxy.port);
    await new Promise<void>((r) => refused.once("close", () => { r(); }));
    expect(proxy.connections()).toBe(0);
    proxy.up();
    const again = await open(proxy.port);
    await expect(reply(again, "back")).resolves.toBe("back");
    again.destroy();
  });

  it("url() points at the control socket through the proxy", async () => {
    proxy = await startProxy(await startEcho());
    expect(proxy.url("/control/ws")).toBe(`ws://127.0.0.1:${String(proxy.port)}/control/ws`);
  });
});
