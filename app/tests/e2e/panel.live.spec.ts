import { expect, test } from "@playwright/test";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { RawCore } from "./rawCore";

/**
 * S08 live (@live): the bot panel against a real jarvisd. Notes are one shared list, so a note
 * another app puts shows here at once (notes.changed), and one added here reaches Core. A file
 * uploaded in Library › Files lands in the bot's workspace, and one Core holds can be opened.
 */
let d: Jarvisd | undefined;
let admin: RawCore | undefined;

test.afterEach(async () => {
  admin?.close();
  await d?.stop();
  admin = undefined;
  d = undefined;
});

const frag = (x: Jarvisd) => new URLSearchParams({ core: x.url, key: x.adminToken }).toString();

async function start(page: import("@playwright/test").Page) {
  d = await startJarvisd({});
  admin = await RawCore.open(d.url, d.adminToken);
  const hired = (await admin.callRaw("bots.hire", { bot: { name: "Forge", personality: "Fixes builds", voice_id: "" } })) as { bot: { id: string } };
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/team/${hired.bot.id}#${frag(d)}`);
  const panel = page.getByRole("region", { name: "Forge's panel" });
  await expect(panel).toBeVisible({ timeout: 20_000 });
  await panel.getByRole("tab", { name: "Library" }).click();
  return { panel, forge: hired.bot.id, core: admin };
}

test("@live a note from another app shows at once; one added here reaches Core", async ({ page }) => {
  test.setTimeout(120_000);
  const { panel, core } = await start(page);
  const notes = panel.getByRole("region", { name: "Notes" });
  await expect(notes).toContainText("No notes yet", { timeout: 15_000 });

  await core.callRaw("notes.put", { title: "From the phone", body: "Buy milk" });
  await expect(notes.getByText("From the phone")).toBeVisible({ timeout: 15_000 });

  await notes.getByRole("button", { name: "Add a note" }).click();
  await notes.getByRole("textbox", { name: "Title" }).fill("From the desktop");
  await notes.getByRole("textbox", { name: "Note" }).fill("Call the plumber");
  await notes.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => {
    const list = (await core.callRaw("notes.list", {})) as { notes: { title: string; body: string }[] };
    return list.notes.find((n) => n.title === "From the desktop")?.body;
  }, { timeout: 15_000 }).toBe("Call the plumber");
});

test("@live a file uploaded here lands in the bot's workspace; one Core holds downloads", async ({ page }) => {
  test.setTimeout(120_000);
  const { panel, forge, core } = await start(page);
  const files = panel.getByRole("region", { name: "Files" });

  await files.getByLabel("Upload a file").setInputFiles({ name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("ship it") });
  await expect(files.getByText("plan.txt")).toBeVisible({ timeout: 15_000 });
  const read = (await core.callRaw("workspace.read", { bot: forge, path: "plan.txt" })) as { data_b64: string };
  expect(Buffer.from(read.data_b64, "base64").toString()).toBe("ship it");

  await core.callRaw("workspace.write", { bot: forge, path: "reports/today.md", data_b64: Buffer.from("# Today").toString("base64") });
  await files.getByRole("button", { name: "Open folder reports" }).click({ timeout: 15_000 });
  const download = page.waitForEvent("download");
  await files.getByRole("button", { name: "Download today.md" }).click();
  const got = await download;
  expect(got.suggestedFilename()).toBe("today.md");
  // The saved bytes are the file's own, not a placeholder or an error page.
  const { readFile } = await import("node:fs/promises");
  expect(await readFile(await got.path(), "utf8")).toBe("# Today");
});
