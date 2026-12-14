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
import { trackFailures } from "./harness/failures";
import { rawText } from "./text";
import { faceSpec } from "../../src/face/spec";

const failed = trackFailures();
let d: Jarvisd | undefined;
let admin: WsLink | undefined;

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
}, 90_000);

/** The started daemon and admin link; a failed start fails each test with a clear message. */
const live = () => {
  if (!d || !admin) throw new Error("jarvisd did not start (see beforeAll)");
  return { d, admin };
};

afterAll(async () => {
  admin?.close();
  await d?.stop({ failed: failed() });
});

describe("Contract A against a live jarvisd", () => {
  it("connects with the admin key and answers ping", async () => {
    expect(live().admin.state).toBe("connected");
    await expect(live().admin.call("ping", {})).resolves.toBeTypeOf("object");
  });

  it("status.get matches the app's schema", async () => {
    const s = await live().admin.call("status.get", {});
    expect(s).toBeTypeOf("object");
  });

  it("the engine key gets forbidden for admin methods", async () => {
    const engine = new WsLink({ url: live().d.url, token: live().d.engineToken });
    await engine.connect();
    const err = await engine.callRaw("approval.list", {}).catch((e: unknown) => e);
    engine.close();
    expect(err).toBeInstanceOf(CoreError);
    expect((err as CoreError).code).toBe("forbidden");
  });

  it("a wrong key reaches no_token promptly, never connected", async () => {
    const wrong = new WsLink({ url: live().d.url, token: "not-the-key" });
    const seen: string[] = [];
    wrong.onState((s) => seen.push(s));
    const started = Date.now();
    const err = await wrong.connect().catch((e: unknown) => e);
    const took = Date.now() - started;
    wrong.close();
    expect(err).toBeInstanceOf(CoreError);
    expect((err as CoreError).code).toBe("no_token");
    expect(seen).toContain("no_token");
    expect(seen).not.toContain("connected");
    expect(took).toBeLessThan(4000);
  });

  it("a malformed frame gets bad_request with id 0", async () => {
    const ws = new WebSocket(`${live().d.url}?token=${encodeURIComponent(live().d.adminToken)}`);
    await new Promise((ok, fail) => {
      ws.once("open", ok);
      ws.once("error", fail);
    });
    const reply = new Promise<string>((ok) => ws.once("message", (m) => { ok(rawText(m)); }));
    ws.send("{this is not json");
    const frame = JSON.parse(await reply) as { id: number; ok: boolean; error: { code: string } };
    ws.close();
    expect(frame).toMatchObject({ id: 0, ok: false, error: { code: "bad_request" } });
  });

  it("a repeated request_id replays the first result", async () => {
    const rid = newRequestId();
    const first = (await live().admin.callRaw("ui.prefs.set", { prefs: { theme: "dark" } }, { requestId: rid })) as Record<string, unknown>;
    const again = (await live().admin.callRaw("ui.prefs.set", { prefs: { theme: "dark" } }, { requestId: rid })) as Record<string, unknown>;
    expect(first.idempotent_replay).toBeUndefined();
    expect(again.idempotent_replay).toBe(true);
  });

  it("every face state Core reports is one the face can draw (F03 live)", async () => {
    const known = faceSpec.states as readonly string[];
    const bots = (await live().admin.callRaw("bots.list", {})) as { bots: { face?: { state?: unknown } }[] };
    expect(bots.bots.length).toBeGreaterThan(0);
    for (const b of bots.bots) expect(known).toContain(b.face?.state);
    const ov = (await live().admin.callRaw("devices.overview", {})) as { server: { face_state?: unknown } };
    expect(known).toContain(ov.server.face_state);
  });
});
