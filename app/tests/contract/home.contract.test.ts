/**
 * S02 live: the methods Home reads, against a real jarvisd, through the app's own schemas
 * (WsLink.call parses every answer). Set JARVISD to a built daemon.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { comingUp, problemItems, reviewItems, setupLeft } from "../../src/screens/home/model";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";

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

afterAll(async () => {
  admin?.close();
  await d?.stop({ failed: failed() });
});

const link = () => {
  if (!admin) throw new Error("jarvisd did not start (see beforeAll)");
  return admin;
};

describe("S02 methods against a live jarvisd", () => {
  it("schedule.list holds a routine made over RPC, with its next run in epoch ms", async () => {
    await link().callRaw("schedule.create", { name: "Water the plants", cron: "0 9 * * *", prompt: "remind me to water the plants" });
    const r = await link().call("schedule.list", {});
    const rows = comingUp(r.schedules, Date.now());
    expect(rows.find((x) => x.name === "Water the plants")?.at).toBeGreaterThan(Date.now());
  });

  it("onboarding.get gives the objectives as open, addressed or skipped", async () => {
    const r = await link().call("onboarding.get", {});
    for (const v of Object.values(r.objectives ?? {})) expect(["open", "addressed", "skipped"]).toContain(v);
    expect(setupLeft(r) === null || (setupLeft(r) ?? 0) > 0).toBe(true);
  });

  it("home.summary gives the executive's face, the team, suggestions and the mode", async () => {
    const r = await link().call("home.summary", {});
    expect(typeof r.executive?.name).toBe("string");
    expect(Array.isArray(r.team)).toBe(true);
    expect(reviewItems(r.proposals ?? [])).toEqual(expect.any(Array));
    expect(typeof r.mode?.mode).toBe("string");
  });

  it("auth.health gives each sign-in's state", async () => {
    const r = await link().call("auth.health", {});
    expect(problemItems(r)).toEqual(expect.any(Array));
  });
});
