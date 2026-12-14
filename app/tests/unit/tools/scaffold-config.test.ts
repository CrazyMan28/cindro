/**
 * Guards for the F01 scaffold: settings whose drift would let `bun run verify` pass while CI
 * or the shipped app fails. Each block names the finding it locks in.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const appDir = fileURLToPath(new URL("../../../", import.meta.url));
const read = (rel: string) => readFileSync(appDir + rel, "utf8");
const readJson = (rel: string): unknown => JSON.parse(read(rel));

interface PackageJson {
  scripts: Record<string, string>;
  devDependencies: Record<string, string>;
}
const pkg = readJson("package.json") as PackageJson;

describe("package.json: verify matches CI", () => {
  it("runs the same Rust gates as the CI rust job (fmt, clippy -D warnings, --locked)", () => {
    expect(pkg.scripts["lint:rust"]).toBe(
      "cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check && " +
        "cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --features contract --locked -- -D warnings",
    );
    expect(pkg.scripts["test:rust"]).toBe("cargo test --manifest-path src-tauri/Cargo.toml --locked");
  });

  it("chains every layer, including coverage, Rust lint and Android, into verify", () => {
    const steps = pkg.scripts.verify?.split(" && ") ?? [];
    expect(steps).toEqual([
      "bun run lint",
      "bun run typecheck",
      "bun run test:unit",
      "bun run test:contract",
      "bun run test:contract:rust",
      "bun run test:browser",
      "bun run lint:rust",
      "bun run test:rust",
      "bun run verify:android",
    ]);
    expect(pkg.scripts["verify:android"]).toBe("bun tools/verify-android.ts");
  });

  it("runs the Rust contract twin against live jarvisd as its own script, like CI's app-contract", () => {
    expect(pkg.scripts["test:contract:rust"]).toBe(
      "cargo test --manifest-path src-tauri/Cargo.toml --locked --features contract --test contract",
    );
  });

  it("measures coverage in the unit layer with an exactly pinned provider", () => {
    expect(pkg.scripts["test:unit"]).toBe("vitest run --project unit --project component --coverage");
    expect(pkg.devDependencies["@vitest/coverage-v8"]).toBe(pkg.devDependencies.vitest);
  });

  it("typechecks the webview code and the Node tooling as separate projects", () => {
    expect(pkg.scripts.typecheck).toBe("tsc -b");
  });

  it("has a script that regenerates the icons from the logo", () => {
    expect(pkg.scripts.icons).toBe("bun tools/icons.ts");
    expect(existsSync(appDir + "src-tauri/app-icon.png")).toBe(false);
  });
});

describe("tsconfig: Node types stay out of webview code", () => {
  type Tsconfig = { compilerOptions?: { types?: string[] }; include?: string[]; references?: { path: string }[] };
  it("splits app (vite/client only) from node (tests, tools, configs)", () => {
    const root = readJson("tsconfig.json") as Tsconfig;
    expect(root.references?.map((r) => r.path)).toEqual(["./tsconfig.app.json", "./tsconfig.node.json"]);
    const app = readJson("tsconfig.app.json") as Tsconfig;
    expect(app.compilerOptions?.types).toEqual(["vite/client"]);
    expect(app.include).toEqual(["src"]);
    const node = readJson("tsconfig.node.json") as Tsconfig;
    expect(node.compilerOptions?.types).toContain("node");
  });
});

describe("dead config", () => {
  it("vitest.workspace.ts has no unused default export", () => {
    expect(read("vitest.workspace.ts")).not.toMatch(/export default/);
  });

  it("eslint.config.js has no allowDefaultProject that disableTypeChecked overrides", () => {
    expect(read("eslint.config.js")).not.toMatch(/allowDefaultProject/);
  });

  it("raw style values are refused in plain CSS (stylelint) and in *.css.ts / TS (ESLint)", () => {
    expect(read("stylelint.config.js")).toMatch(/"color-no-hex": true/);
    const eslint = read("eslint.config.js");
    expect(eslint).toMatch(/"cindro\/no-raw-style-values": "error"/);
    expect(eslint).toMatch(/files: \["src\/\*\*\/\*\.\{ts,tsx\}"\]/);
  });
});

describe("src-tauri", () => {
  const cargo = read("src-tauri/Cargo.toml");

  it("declares the real MSRV of the locked Tauri crates", () => {
    expect(cargo).toMatch(/^rust-version = "1\.92"$/m);
  });

  it("builds no iOS-only staticlib", () => {
    expect(cargo).toMatch(/^crate-type = \["cdylib", "rlib"\]$/m);
  });

  it("does not track the generated ACL schemas", () => {
    expect(read("src-tauri/.gitignore").split("\n")).toContain("/gen/schemas");
    const tracked = execFileSync("git", ["ls-files", "src-tauri/gen/schemas"], { cwd: appDir, encoding: "utf8" });
    expect(tracked.trim()).toBe("");
  });

  it("ships a preview config so CI installers do not collide with the installed Cindro", () => {
    type Preview = {
      productName?: string;
      mainBinaryName?: string;
      identifier?: string;
      bundle?: { windows?: { nsis?: { startMenuFolder?: string } } };
    };
    const preview = readJson("src-tauri/tauri.preview.conf.json") as Preview;
    // Distinct name, Start-menu folder, deb package (cindro-preview) and exe: the NSIS
    // "app is running" check and the .desktop `Exec=` (a PATH lookup) both go by the binary
    // name, so `cindro-sidebar` would match the Qt app in ~/.local/bin or on Windows.
    // (An absolute `Exec=/usr/bin/...` template is not an option: the AppImage reuses the
    // deb's .desktop file and its AppRun then fails to find /usr/bin/<exe>.)
    expect(preview.productName).toBe("Cindro Preview");
    expect(preview.mainBinaryName).toBe("cindro-preview");
    expect(preview.bundle?.windows?.nsis?.startMenuFolder).toBe("Cindro Preview");
    // Its own identifier: the single-instance endpoint follows it (cindro-preview, not the Qt
    // app's cindro-sidebar), and so do its config and data dirs.
    expect(preview.identifier).toBe("com.cindro.preview");
  });
});

describe("Android project", () => {
  const gradle = read("src-tauri/gen/android/app/build.gradle.kts");
  const debugBlock = /getByName\("debug"\) \{([\s\S]*?)\n {8}\}/.exec(gradle)?.[1] ?? "";

  it("gives the debuggable build its own identity next to the release and the Compose debug app", () => {
    expect(debugBlock).toMatch(/applicationIdSuffix = "\.next\.debug"/);
    expect(debugBlock).toMatch(/versionNameSuffix = "-debug"/);
    expect(debugBlock).toMatch(/resValue\("string", "app_name", "Cindro \(debug\)"\)/);
    expect(gradle).toMatch(/applicationId = "com\.cindro\.app"/);
    // The Tauri CLI rewrites the debug suffix in build.gradle.kts from this setting.
    const conf = readJson("src-tauri/tauri.conf.json") as {
      bundle: { android: { debugApplicationIdSuffix?: string } };
    };
    expect(conf.bundle.android.debugApplicationIdSuffix).toBe(".next.debug");
  });

  it("scopes the FileProvider to the camera-capture dir Tauri's webview writes, not shared storage", () => {
    // Tauri's generated RustWebChromeClient serves <input type=file capture> through
    // `${packageName}.fileprovider`, writing to getExternalFilesDir(DIRECTORY_PICTURES).
    const paths = read("src-tauri/gen/android/app/src/main/res/xml/file_paths.xml");
    const entries = [...paths.matchAll(/<([a-z-]+-path)\b[^>]*\/>/g)].map((m) => m[0]);
    expect(entries).toEqual(['<external-files-path name="captures" path="Pictures/" />']);
  });

  it("ignores the Kotlin daemon's .kotlin dir", () => {
    expect(read("src-tauri/gen/android/.gitignore").split("\n")).toContain(".kotlin");
  });
});
