import { expect, test } from "@playwright/test";
import WebSocket from "ws";
import type { CoreLink } from "../../src/protocol/link/CoreLink";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { startMockBrain, type MockBrain } from "../contract/harness/mockBrain";
import { apiChat } from "../contract/harness/session";

/**
 * S02 live (@live): Home reads a real Core. A schedule made over RPC shows in Coming up with a
 * countdown; the mock brain's order_propose raises a real approval and Needs you lists it.
 */
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let admin: RawCore | undefined;

/** A bare Contract A client for the test's own RPCs (the app's WsLink needs Vite's env). */
class RawCore {
  private next = 1;
  private readonly waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();
  private readonly listeners = new Set<(e: { event: string; data: unknown }) => void>();
  private constructor(private readonly ws: WebSocket) {
    ws.on("message", (raw: Buffer) => {
      const f = JSON.parse(raw.toString()) as { id?: number; ok?: boolean; result?: unknown; error?: { message?: string }; event?: string; data?: unknown };
      if (typeof f.event === "string") for (const fn of this.listeners) fn({ event: f.event, data: f.data });
      const w = f.id !== undefined ? this.waiting.get(f.id) : undefined;
      if (!w || f.id === undefined) return;
      this.waiting.delete(f.id);
      if (f.ok === false) w.fail(new Error(f.error?.message ?? "error"));
      else w.ok(f.result);
    });
  }
  static async open(url: string, key: string): Promise<RawCore> {
    const ws = new WebSocket(`${url}?token=${encodeURIComponent(key)}`);
    await new Promise((ok, fail) => { ws.once("open", ok); ws.once("error", fail); });
    return new RawCore(ws);
  }
  callRaw(method: string, params: unknown): Promise<unknown> {
    const id = this.next++;
    return new Promise((ok, fail) => {
      this.waiting.set(id, { ok, fail });
      this.ws.send(JSON.stringify({ v: 1, id, method, params }));
    });
  }
  onEvent(fn: (e: { event: string; data: unknown }) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  close(): void { this.ws.close(); }
}
test.afterEach(async () => {
  admin?.close();
  await d?.stop();
  await brain?.close();
  admin = undefined;
  d = undefined;
  brain = undefined;
});

test("@live Coming up counts down to a real schedule; Needs you lists a real approval", async ({ page }) => {
  test.setTimeout(150_000);
  brain = await startMockBrain([
    {
      when: (r) => r.lastUserText().includes("HOME_LIVE"),
      call: [{ name: "order_propose", args: { title: "Evening tidy", kind: "prompt", every_min: 1440, instructions: "Tidy the shared notes.", status: "Proposing a routine" } }],
    },
    { say: "Proposed an evening tidy for your OK." },
  ]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await RawCore.open(d.url, d.adminToken);
  await admin.callRaw("schedule.create", { name: "Water the plants", cron: "0 9 * * *", prompt: "remind me to water the plants" });

  await page.setViewportSize({ width: 1280, height: 800 });
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.goto(`/home#${frag}`);
  const main = page.getByRole("main");
  const next = main.getByRole("region", { name: "Coming up" });
  await expect(next.getByRole("listitem").filter({ hasText: "Water the plants" })).toContainText(/in \d+ (min|h)|[A-Z][a-z]{2} \d/, { timeout: 20_000 });

  const sid = await apiChat(admin as unknown as CoreLink);
  await admin.callRaw("session.send", { session_id: sid, text: "HOME_LIVE: tidy my notes every evening" });
  const needs = main.getByRole("region", { name: "Needs you" });
  await expect(needs).toContainText("Evening tidy", { timeout: 30_000 });
});
