/**
 * `bun run icons`: regenerates the app icons from the Cindro logo (packaging/cindro.svg).
 *
 * `tauri icon` writes every platform's set. This keeps only what the app ships: the files
 * listed in tauri.conf.json `bundle.icon` (Linux and Windows) and the Android launcher
 * mipmaps. The Apple (icns, ios/) and Microsoft Store (Square*, StoreLogo) outputs are dropped.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = fileURLToPath(new URL("..", import.meta.url));
const source = join(appDir, "..", "packaging", "cindro.svg");
const iconsDir = join(appDir, "src-tauri", "icons");
const androidRes = join(appDir, "src-tauri", "gen", "android", "app", "src", "main", "res");

const config = JSON.parse(readFileSync(join(appDir, "src-tauri", "tauri.conf.json"), "utf8")) as {
  bundle: { icon: string[] };
};

const out = mkdtempSync(join(tmpdir(), "cindro-icons-"));
try {
  const result = spawnSync("bun", ["run", "tauri", "icon", source, "-o", out], {
    cwd: appDir,
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);

  for (const icon of config.bundle.icon) {
    const name = icon.replace(/^icons\//, "");
    cpSync(join(out, name), join(iconsDir, name));
  }
  cpSync(join(out, "android"), androidRes, { recursive: true });
  console.log(`icons: updated ${String(config.bundle.icon.length)} bundle icons and the Android mipmaps`);
} finally {
  rmSync(out, { recursive: true, force: true });
}
