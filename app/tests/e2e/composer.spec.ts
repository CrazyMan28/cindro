import { expect, test, type Locator, type Page } from "@playwright/test";
import { contrast } from "../../src/design/contrast";
import { ScriptedCore, history } from "./scriptedCore";

/**
 * S05 review fixes, in the built app against a scripted Core (scriptedCore.ts):
 * - the composer works with the keyboard alone (PLAN S05 DoD), with one focus ring at a time;
 * - Send and Stop stay side by side, the well has room under it, the thread keeps its end in view
 *   as the field grows, the `/` menu's highlight is visible and kept in view;
 * - on the phone nothing floats over the composer and every control is 44 px to touch;
 * - the field grows where the webview has no CSS field-sizing (WebKitGTK);
 * - the menu, chips and Stop move (MOTION §2), and only fade under reduced motion.
 */

/** An 8×8 orange PNG. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC", "base64");

const runningRows = () => history([{ kind: "message", role: "user", text: "Now refactor the release script" }, { kind: "turn_started" }]);

async function chat(page: Page, core = new ScriptedCore(), path = "/team/forge") {
  await core.open(page, path);
  const field = page.getByRole("combobox", { name: "Message Forge" });
  await expect(field).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("log", { name: "Chat with Forge" })).toContainText("nightly build", { timeout: 15_000 });
  return { core, field, well: field.locator("xpath=ancestor::*[@data-part='well'][1]") };
}

async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error("not laid out");
  return b;
}

/** Tab until `target` has focus (keyboard only); fails after `max` presses. */
async function tabTo(page: Page, target: Locator, max = 40) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("never reached by Tab");
}

const focusedName = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null;
  return el?.getAttribute("aria-label") ?? el?.textContent.trim() ?? "";
});

test.describe("keyboard alone (desktop)", () => {
  test("type, new line, the / menu with arrows, Enter and Esc, Tab through every control, and send", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { core, field, well } = await chat(page);
    await tabTo(page, field);
    // One ring: the well's, never a second box inside it (UI review 2).
    expect(await field.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
    expect(await well.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe("none");

    await page.keyboard.type("first line");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("second line");
    await expect(field).toHaveValue("first line\nsecond line");
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");

    await page.keyboard.type("/");
    const menu = page.getByRole("listbox", { name: "Commands" });
    await expect(menu).toBeVisible();
    // Past the commands (one of them opens a page) to the first skill, which goes into the field.
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(field).toHaveValue(/^\/\S+ $/);
    await expect(menu).toBeHidden();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("/go");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(field).toHaveValue("/go");
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");

    // Tab walks the controls in order, each with a visible ring, then Shift+Tab comes back.
    const order: string[] = [];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      order.push(await focusedName(page));
      expect(await page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle)).not.toBe("none");
    }
    expect(order).toEqual(["Chat", "Plan", "Co-worker", "Add an image", "Commands", "Send"]);
    for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+Tab");
    await expect(field).toBeFocused();

    await page.keyboard.type("hello there");
    await page.keyboard.press("Enter");
    await expect.poll(() => core.seen("session.send").map((p) => p.text)).toEqual(["hello there"]);
    await expect(field).toHaveValue("");
  });

  test("the image button opens the picker from the keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { field } = await chat(page);
    await tabTo(page, field);
    const chooser = page.waitForEvent("filechooser");
    await tabTo(page, page.getByRole("button", { name: "Add an image" }));
    await page.keyboard.press("Enter");
    const fc = await chooser;
    expect(fc.isMultiple()).toBe(true);
  });

  test("Ctrl+. stops a running turn: Stopping… until Core's final", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const core = new ScriptedCore({ rows: runningRows(), state: "running" });
    await core.open(page, "/team/forge");
    const field = page.getByRole("combobox", { name: "Message Forge" });
    await expect(page.getByRole("button", { name: "Queue" })).toBeVisible({ timeout: 15_000 });
    await field.focus();
    await page.keyboard.press("Control+.");
    await expect(page.getByRole("button", { name: "Stopping…" })).toBeDisabled();
    expect(core.seen("session.cancel")).toHaveLength(1);
    core.push({ kind: "final", cancelled: true });
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Stop/ })).toHaveCount(0);
  });
});

test.describe("layout (desktop)", () => {
  test("Send and Stop sit side by side on one row while a turn runs, Stop first", async ({ page }) => {
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: 800 });
      const core = new ScriptedCore({ rows: runningRows(), state: "running", plan: { restricted: true, source: "settings" } });
      await core.open(page, "/team/forge");
      const send = page.getByRole("button", { name: "Queue" });
      const stop = page.getByRole("button", { name: "Stop", exact: true });
      await expect(send).toBeVisible({ timeout: 15_000 });
      const [a, b] = [await box(stop), await box(send)];
      expect(Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)), `same row at ${String(width)}`).toBeLessThan(2);
      expect(a.x + a.width).toBeLessThanOrEqual(b.x);
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  });

  test("in a window as narrow as a phone the toolbar keeps one row: modes, image, Commands, Stop and Send", async ({ page }) => {
    const centre = async (l: Locator) => {
      const b = await box(l);
      return b.y + b.height / 2;
    };
    await page.setViewportSize({ width: 390, height: 844 });
    for (const running of [false, true]) {
      await page.goto("about:blank");
      const core = running ? new ScriptedCore({ rows: runningRows(), state: "running" }) : new ScriptedCore();
      await core.open(page, "/team/forge");
      const send = page.getByRole("button", { name: running ? "Queue" : "Send" });
      await expect(send).toBeVisible({ timeout: 15_000 });
      const row = await centre(send);
      const others = [page.getByRole("button", { name: "Co-worker" }), page.getByRole("button", { name: "Add an image" }), page.getByRole("button", { name: "Commands" })];
      if (running) others.push(page.getByRole("button", { name: "Stop", exact: true }));
      for (const o of others) expect(Math.abs((await centre(o)) - row), `one row${running ? " while running" : ""}`).toBeLessThan(2);
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  });

  test("the well has room under it, and the thread keeps its end in view as the field grows", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { field, well } = await chat(page);
    const b = await box(well);
    expect(800 - (b.y + b.height)).toBeGreaterThanOrEqual(12);
    const log = page.getByRole("log", { name: "Chat with Forge" });
    const gap = () => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    await expect.poll(gap).toBeLessThanOrEqual(2);
    await field.focus();
    for (let i = 0; i < 7; i++) {
      await page.keyboard.type(`line ${String(i)}`);
      await page.keyboard.press("Shift+Enter");
    }
    await expect.poll(gap).toBeLessThanOrEqual(2);
  });

  test("the / menu: a visible highlight kept in view, no taller than 420 px, rows centred", async ({ page }) => {
    for (const theme of ["dark", "light"] as const) {
      await page.setViewportSize({ width: 1280, height: 800 });
      const { field } = await chat(page, new ScriptedCore(), `/team/forge?theme=${theme}`);
      // The draft survives the reload between themes: start from an empty field.
      await field.fill("");
      await field.focus();
      await page.keyboard.type("/");
      const menu = page.getByRole("listbox", { name: "Commands" });
      await expect(menu).toBeVisible();
      const card = page.locator("[data-part='slash']");
      expect((await box(card)).height).toBeLessThanOrEqual(420);
      for (let i = 0; i < 15; i++) await page.keyboard.press("ArrowDown");
      const active = page.locator("[role='option'][aria-selected='true']");
      await expect(active).toHaveCount(1);
      await page.waitForTimeout(400);
      const [o, c] = [await box(active), await box(card)];
      expect(o.y).toBeGreaterThanOrEqual(c.y - 1);
      expect(o.y + o.height).toBeLessThanOrEqual(c.y + c.height + 1);
      const colours = await active.evaluate((el) => {
        const cardEl = el.closest("[data-part='slash']") as HTMLElement;
        return { on: getComputedStyle(el).backgroundColor, card: getComputedStyle(cardEl).backgroundColor, align: getComputedStyle(el).alignItems, shadow: getComputedStyle(el).boxShadow };
      });
      expect(contrast(rgbHex(colours.on), rgbHex(colours.card)), `${theme} highlight`).toBeGreaterThanOrEqual(1.3);
      expect(colours.align).toBe("center");
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  });

  test("the can't-see-images hint is one short row", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { field } = await chat(page, new ScriptedCore({ vision: false }));
    await page.getByLabel("Attach images").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: PNG });
    const hint = page.getByText("Forge's brain can't see images").locator("..");
    await expect(hint).toBeVisible();
    expect((await box(hint)).height).toBeLessThanOrEqual(36);
    await expect(field).toBeVisible();
  });

  test("Send reacts to the pointer; in light the pressed mode isn't a second ink pill", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await chat(page, new ScriptedCore(), "/team/forge?theme=light");
    const send = page.getByRole("button", { name: "Send" });
    const before = await send.evaluate((el) => getComputedStyle(el).filter);
    await send.hover();
    await expect.poll(() => send.evaluate((el) => getComputedStyle(el).filter)).not.toBe(before);
    const chatMode = page.getByRole("group", { name: "Chat mode" }).getByRole("button", { name: "Chat" });
    await expect(chatMode).toHaveAttribute("aria-pressed", "true");
    const [m, s] = await Promise.all([chatMode.evaluate((el) => getComputedStyle(el).backgroundColor), send.evaluate((el) => getComputedStyle(el).backgroundColor)]);
    expect(m).not.toBe(s);
  });
});

test.describe("the field without CSS field-sizing (WebKitGTK)", () => {
  test("still grows with its lines", async ({ page }) => {
    await page.addInitScript(() => {
      const orig = CSS.supports.bind(CSS);
      const fake = (a: string, b?: string) => (a === "field-sizing" || a.startsWith("(field-sizing") ? false : b === undefined ? orig(a) : orig(a, b));
      Object.defineProperty(CSS, "supports", { configurable: true, value: fake });
      const s = document.createElement("style");
      s.textContent = "textarea { field-sizing: fixed !important; }";
      document.addEventListener("DOMContentLoaded", () => { document.head.append(s); });
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    const { field } = await chat(page);
    const one = (await box(field)).height;
    await field.focus();
    await page.keyboard.type("a");
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("b");
    }
    await expect.poll(async () => (await box(field)).height).toBeGreaterThan(one * 2);
  });
});

test.describe("motion (MOTION §2)", () => {
  /** What the menu looked like the moment it was added: motion's first frame. */
  async function firstFrame(page: Page) {
    await page.evaluate(() => {
      const w = window as unknown as { __first?: { opacity: string; transform: string } };
      delete w.__first;
      const mo = new MutationObserver(() => {
        const el = document.querySelector("[data-part='slash']");
        if (el && !w.__first) {
          const cs = getComputedStyle(el);
          w.__first = { opacity: cs.opacity, transform: cs.transform };
          mo.disconnect();
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    });
    await page.keyboard.type("/");
    await expect(page.getByRole("listbox", { name: "Commands" })).toBeVisible();
    return page.evaluate(() => (window as unknown as { __first?: { opacity: string; transform: string } }).__first);
  }

  test("the / menu rises in; under reduced motion it only fades", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { field } = await chat(page);
    await field.focus();
    const full = await firstFrame(page);
    expect(Number(full?.opacity)).toBeLessThan(1);
    expect(full?.transform).not.toBe("none");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Backspace");
    await expect(page.getByRole("listbox", { name: "Commands" })).toBeHidden();
    const calm = await firstFrame(page);
    expect(Number(calm?.opacity)).toBeLessThan(1);
    expect(calm?.transform).toBe("none");
  });
});

test.describe("on the phone (412 × 915, touch)", () => {
  test.use({
    viewport: { width: 412, height: 915 },
    hasTouch: true,
    isMobile: true,
    userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36",
  });

  test("nothing floats over the composer: Send takes a tap and the field takes typing", async ({ page }) => {
    const { core, field, well } = await chat(page);
    const send = page.getByRole("button", { name: "Send" });
    const s = await box(send);
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label") ?? "", { x: s.x + s.width / 2, y: s.y + s.height / 2 });
    expect(hit).toBe("Send");
    await field.tap();
    await page.keyboard.type("from the phone");
    await send.tap();
    await expect.poll(() => core.seen("session.send").map((p) => p.text)).toEqual(["from the phone"]);
    // The well is inset from the screen's edges and sits above the bottom bar.
    const w = await box(well);
    expect(w.x).toBeGreaterThanOrEqual(8);
    expect(412 - (w.x + w.width)).toBeGreaterThanOrEqual(8);
    const bar = await box(page.getByRole("navigation", { name: "Main" }));
    expect(bar.y - (w.y + w.height)).toBeGreaterThanOrEqual(6);
  });

  test("every composer control is at least 44 px to touch", async ({ page }) => {
    const { field } = await chat(page, new ScriptedCore({ vision: false }));
    await page.getByLabel("Attach images").setInputFiles({ name: "a-very-long-screenshot-name-from-the-phone.png", mimeType: "image/png", buffer: PNG });
    await field.tap();
    await page.keyboard.type("open my inbox");
    await expect(page.getByRole("button", { name: "Open Inbox" })).toBeVisible();
    // The mode pill as a whole: its segments are 40 inside its padding.
    const targets = [
      page.getByRole("group", { name: "Chat mode" }),
      page.getByRole("button", { name: /^Remove / }),
      page.getByRole("button", { name: "Open Inbox" }),
      page.getByRole("button", { name: "Add an image" }),
      page.getByRole("button", { name: "Commands" }),
      page.getByRole("button", { name: "Send" }),
      page.getByRole("button", { name: "Switch" }),
    ];
    for (const t of targets) {
      // Layout height (offsetHeight), so a chip still landing (scaled) is measured at its real size.
      const b = await t.evaluate((el) => ({ h: (el as HTMLElement).offsetHeight, name: el.getAttribute("aria-label") ?? el.textContent }));
      if (b.name === "Chat mode") {
        const seg = await t.getByRole("button", { name: "Chat" }).evaluate((el) => (el as HTMLElement).offsetHeight);
        expect(seg).toBeGreaterThanOrEqual(40);
      }
      expect(b.h, `${b.name} height`).toBeGreaterThanOrEqual(44);
    }
  });
});

/** `rgb(r, g, b)` → `#rrggbb`. */
function rgbHex(rgb: string): string {
  const [r = 0, g = 0, b = 0] = (rgb.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  return `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;
}
