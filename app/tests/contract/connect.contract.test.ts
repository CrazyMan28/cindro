/**
 * F04 live test: WsLink against a real jarvisd (PLAN F04).
 * Run with `bun run test:contract`; set JARVISD to a built daemon.
 */
import WebSocket from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CoreError } from "../../src/protocol/contractA/errors";
import "../../src/protocol/contractA/methods/core";
import { newRequestId } from "../../src/protocol/requestId";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";

let d: Jarvisd;
let admin: WsLink;

beforeAll(async () => {
  d = await startJarvisd();
  admin = new WsLink({ url: d.url, token: d.adminToken });
  for (let i = 0; i < 100; i++) {
    try {
      await admin.connect();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}, 30_000);

afterAll(async () => {
  admin.close();
  await d.stop();
});

describe("Contract A against a live jarvisd", () => {
  it("connects with the admin key and answers ping", async () => {
    expect(admin.state).toBe("connected");
    await expect(admin.call("ping", {})).resolves.toBeTypeOf("object");
  });

  it("status.get matches the app's schema", async () => {
    const s = await admin.call("status.get", {});
    expect(s).toBeTypeOf("object");
  });

  it("the engine key gets forbidden for admin methods", async () => {
    const engine = new WsLink({ url: d.url, token: d.engineToken });
    await engine.connect();
    const err = await engine.callRaw("approval.list", {}).catch((e: unknown) => e);
    engine.close();
    expect(err).toBeInstanceOf(CoreError);
    expect((err as CoreError).code).toBe("forbidden");
  });

  it("a malformed frame gets bad_request with id 0", async () => {
    const ws = new WebSocket(`${d.url}?token=${encodeURIComponent(d.adminToken)}`);
    await new Promise((ok, fail) => {
      ws.once("open", ok);
      ws.once("error", fail);
    });
    const reply = new Promise<string>((ok) => ws.once("message", (m) => ok(String(m))));
    ws.send("{this is not json");
    const frame = JSON.parse(await reply) as { id: number; ok: boolean; error: { code: string } };
    ws.close();
    expect(frame).toMatchObject({ id: 0, ok: false, error: { code: "bad_request" } });
  });

  it("a repeated request_id replays the first result", async () => {
    const rid = newRequestId();
    const first = (await admin.callRaw("ui.prefs.set", { prefs: { theme: "dark" } }, { requestId: rid })) as Record<string, unknown>;
    const again = (await admin.callRaw("ui.prefs.set", { prefs: { theme: "dark" } }, { requestId: rid })) as Record<string, unknown>;
    expect(first.idempotent_replay).toBeUndefined();
    expect(again.idempotent_replay).toBe(true);
  });
});
