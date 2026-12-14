import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { startMockBrain, type MockBrain } from "../contract/harness/mockBrain";
import { MOCK_MODEL } from "../contract/harness/session";
import { RawCore } from "./rawCore";

/**
 * L03 live: the classic exec bot renders a live card on the mock brain; the chat shows it and its
 * CPU reading fills in; the Canvas tab shows it; the pop-out page shows it on its own and keeps
 * reading. (The real pop-out window needs tauri-driver: V01.)
 */
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;

test.afterEach(async () => {
  await d?.stop();
  await brain?.close();
  d = undefined;
  brain = undefined;
});

const CPU = { type: "column", state: { cpu: null }, bindings: { cpu: "core.cpu_percent" }, children: [{ type: "gauge", label: "CPU", value: { get: "cpu" }, min: 0, max: 100, unit: "%" }] };

test("@live a live card: chat, reading, canvas, pop-out page", async ({ page }) => {
  test.setTimeout(180_000);
  brain = await startMockBrain([
    { when: (r) => r.lastUserText().includes("WIDGET_E2E"), call: [{ name: "render_widget", args: { title: "CPU now", id: "cpu", spec: CPU } }] },
    { when: (r) => r.lastToolText() !== "", say: "There it is." },
  ]);
  d = await startJarvisd({ mockBrain: brain, env: { JARVIS_DEFAULT_BOT_ARCHITECTURE: "classic" } });
  const admin = await RawCore.open(d.url, d.adminToken);
  await admin.callRaw("settings.set", { patch: { default_brain: "api", default_model: MOCK_MODEL } });
  await admin.callRaw("bots.architecture.set", { id: "exec", architecture: "classic" }).catch(() => undefined);
  const standing = (await admin.callRaw("bots.standing", { id: "exec" })) as { session_id: string };
  const sid = standing.session_id;
  await admin.callRaw("session.switch_brain", { session_id: sid, brain: "api", model: MOCK_MODEL });
  await admin.callRaw("session.send", { session_id: sid, text: "WIDGET_E2E: show my cpu" });
  await brain.drained(30_000);
  admin.close();

  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/team/exec#${frag}`);
  const card = page.getByRole("article", { name: "CPU now" });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card.getByRole("meter", { name: "CPU" })).toBeVisible({ timeout: 20_000 });

  await page.goto(`/team/exec/task/canvas#${frag}`);
  const canvas = page.getByRole("region", { name: "Cindro's canvas" });
  await expect(canvas.getByRole("article", { name: "CPU now" })).toBeVisible({ timeout: 30_000 });

  const cardId = await canvas.getByRole("article", { name: "CPU now" }).getAttribute("data-card");
  expect(cardId).toMatch(/^widget_/);
  await page.goto(`/popout/${sid}/${cardId ?? ""}#${frag}`);
  const pop = page.getByRole("article", { name: "CPU now" });
  await expect(pop.getByRole("meter", { name: "CPU" })).toBeVisible({ timeout: 30_000 });
  const first = await pop.getByRole("meter", { name: "CPU" }).getAttribute("aria-valuenow");
  expect(first).not.toBeNull();
});
