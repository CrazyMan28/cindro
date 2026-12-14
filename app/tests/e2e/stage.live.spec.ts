import { expect, test, type Page } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";

/**
 * L01 live: a fresh Core. Open on the bot's panel grows the peek into the Stage, which fills its
 * column, says where the computer runs (from Core's own agent_desktop.info answer), holds the
 * viewing lease and asks for a live watch; Close lets the lease go (and unwatches, when Core gave
 * a watch). A tap on the app's control socket checks every one of those calls. With
 * CINDRO_AGENT_DESKTOP=1 (the self-hosted runner, which has sway and the engine) frames arrive,
 * you take the controls, a click goes through (its answer is waited for) and you hand back.
 */
let d: Jarvisd | undefined;

test.afterEach(async () => {
  await d?.stop();
  d = undefined;
});

interface Sent { id?: number; method?: string; params?: Record<string, unknown> }
interface Answer { id?: number; ok?: boolean; result?: Record<string, unknown>; error?: { code?: string } }

/** Every Contract A request the page sends, and every answer it gets, by id. */
function tap(page: Page) {
  const sent: Sent[] = [];
  const answers = new Map<number, Answer>();
  const parse = (payload: string | Buffer): unknown => {
    if (typeof payload !== "string") return undefined;
    try {
      return JSON.parse(payload);
    } catch {
      return undefined;
    }
  };
  page.on("websocket", (ws) => {
    ws.on("framesent", (f) => {
      const m = parse(f.payload) as Sent | undefined;
      if (m?.method) sent.push(m);
    });
    ws.on("framereceived", (f) => {
      const m = parse(f.payload) as Answer | undefined;
      if (typeof m?.id === "number" && ("ok" in m || "result" in m || "error" in m)) answers.set(m.id, m);
    });
  });
  const calls = (method: string) => sent.filter((m) => m.method === method);
  const answerTo = (method: string, match: (p: Record<string, unknown>) => boolean = () => true) =>
    calls(method).filter((m) => match(m.params ?? {})).map((m) => (typeof m.id === "number" ? answers.get(m.id) : undefined)).find(Boolean);
  return { calls, answerTo };
}

const lease = (active: boolean) => (p: Record<string, unknown>) => p.scope === "desktop-bot:exec" && p.kind === "desktop" && p.active === active;

test("@live stage: peek → Stage → where it runs → Close; with a desktop, drive and hand back", async ({ page }) => {
  test.setTimeout(180_000);
  d = await startJarvisd({});
  const wire = tap(page);
  const frag = new URLSearchParams({ core: d.url, key: d.adminToken }).toString();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/team/exec#${frag}`);

  const peek = page.getByRole("figure", { name: "Cindro's computer" });
  await expect(peek.getByRole("img", { name: "Cindro's screen" })).toBeAttached({ timeout: 20_000 });
  await peek.getByRole("button", { name: /^Open Cindro's computer/ }).click();
  await expect(page).toHaveURL(/\/team\/exec\/task\/computer/);

  const stage = page.getByRole("region", { name: "Cindro's computer" });
  await expect(stage).toBeVisible();

  // The Stage fills its column (it is the bot's computer, big).
  const fill = await stage.evaluate((el) => {
    const parent = el.parentElement;
    if (!parent) return 0;
    const cs = getComputedStyle(parent);
    const inner = parent.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return el.getBoundingClientRect().width / inner;
  });
  expect(fill).toBeGreaterThan(0.99);

  // Where it runs, in the words for what Core answered.
  await expect.poll(() => wire.answerTo("agent_desktop.info", (p) => p.bot_id === "exec")?.ok, { timeout: 15_000 }).toBe(true);
  const info = wire.answerTo("agent_desktop.info", (p) => p.bot_id === "exec")?.result ?? {};
  const where = info.location === "cindro-core" ? "Cindro's server desktop" : info.isolated ? "Isolated desktop on your laptop" : "Desktop on your laptop";
  await expect(stage.getByText(where, { exact: true })).toBeVisible({ timeout: 15_000 });

  // The lease is held and a live watch is asked for; neither is a mutating call.
  await expect.poll(() => wire.calls("widget.viewing").some((m) => lease(true)(m.params ?? {})), { timeout: 15_000 }).toBe(true);
  await expect.poll(() => wire.calls("desktop.watch").some((m) => m.params?.mode === "live" && m.params.bot_id === "exec"), { timeout: 15_000 }).toBe(true);
  for (const m of [...wire.calls("widget.viewing"), ...wire.calls("desktop.watch")]) expect(m.params).not.toHaveProperty("request_id");

  if (process.env.CINDRO_AGENT_DESKTOP === "1") {
    await expect(stage.locator("[data-picture]")).toHaveAttribute("data-picture", "live", { timeout: 60_000 });
    await stage.getByRole("button", { name: "Take the controls" }).click();
    await expect(stage.getByRole("button", { name: "Hand back" })).toBeVisible({ timeout: 30_000 });
    const box = await stage.locator("canvas").boundingBox();
    if (!box) throw new Error("no picture");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    // Wait for Core's answer to the click itself, then check nothing went wrong.
    await expect.poll(() => wire.answerTo("desktop.input")?.ok, { timeout: 15_000 }).toBe(true);
    await expect(stage.getByText("The computer didn't answer.")).toHaveCount(0);
    await stage.getByRole("button", { name: "Hand back" }).click();
    await expect(stage.getByRole("button", { name: "Take the controls" })).toBeVisible({ timeout: 30_000 });
  } else {
    // A fresh Core with no agent desktop: the watch is refused, so there is nothing to unwatch.
    await expect.poll(() => wire.answerTo("desktop.watch", (p) => p.mode === "live")?.error?.code, { timeout: 15_000 }).toBe("no_agent_desktop");
  }

  const watched = wire.answerTo("desktop.watch", (p) => p.mode === "live")?.result?.watch_id;
  const before = { viewing: wire.calls("widget.viewing").length, unwatch: wire.calls("desktop.unwatch").length };

  await stage.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/team\/exec$/);

  // Close lets the lease go, and drops the live watch Core gave.
  await expect.poll(() => wire.calls("widget.viewing").slice(before.viewing).some((m) => lease(false)(m.params ?? {})), { timeout: 15_000 }).toBe(true);
  if (typeof watched === "string") {
    await expect.poll(() => wire.calls("desktop.unwatch").slice(before.unwatch).some((m) => m.params?.watch_id === watched), { timeout: 15_000 }).toBe(true);
  }
});
