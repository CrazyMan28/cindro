import { ESLint, type Linter } from "eslint";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import cindro from "../../../../tools/lint-rules/index.js";

const APP = resolve(__dirname, "../../../..");

/** Seeded violations, linted with the app's real config: each must fail with its rule. */
const SEEDED: [rule: string, file: string, code: string][] = [
  ["no-raw-style-values", "src/seed/s.css.ts", 'export const a = style({ color: "#ff00aa" });\n'],
  ["empty-state-action", "src/seed/A.tsx", 'export const A = () => <EmptyState title="x" />;\n'],
  ["glossary-copy", "src/copy/seed.ts", 'export const s = "Your session ended";\n'],
  ["glossary-copy", "src/seed/G.tsx", "export const G = () => <p>Your session ended</p>;\n"],
  ["glossary-copy", "src/seed/H.tsx", 'export const H = () => <ErrorState what="It stopped" why="Open a terminal" action={a} />;\n'],
  ["no-faint-on-raised", "src/seed/a.css.ts", "export const a = style({ background: vars.color.s3, color: vars.color.faint });\n"],
  ["no-secret-log", "src/seed/log.ts", "export const f = (token: string) => { console.log(token); };\n"],
  ["no-secret-log", "tests/fake-daemon/seed.ts", "export const f = (token: string) => { console.log(token); };\n"],
  ["no-secret-log", "tools/seed.ts", "export const f = (token: string) => { console.log(token); };\n"],
  [
    "one-primary-per-card",
    "src/seed/C.tsx",
    'export const C = () => <Card><Button variant="primary">a</Button><Button variant="primary">b</Button></Card>;\n',
  ],
  ["no-raw-ids-in-simple", "src/seed/D.tsx", "export const D = (d: { device_id: string }) => <li>{d.device_id}</li>;\n"],
  ["no-raw-motion-values", "src/seed/M.tsx", "export const M = (f: () => void) => setTimeout(f, 300);\n"],
  ["no-raw-motion-values", "src/ui/useSeed.ts", "export const M = (f: () => void) => setTimeout(f, 300);\n"],
  ["no-link-in-components", "src/seed/L.tsx", 'export const L = () => fetch("/x");\n'],
  ["no-link-in-components", "src/screens/home/useSeed.ts", 'export const L = () => fetch("/x");\n'],
];

const RULES = Object.keys(cindro.rules).map((r) => `cindro/${r}`);
const severity = (entry: Linter.RuleEntry | undefined): number => {
  const level = Array.isArray(entry) ? entry[0] : entry;
  return level === "error" || level === 2 ? 2 : level === "warn" || level === 1 ? 1 : 0;
};

describe("eslint-plugin-cindro is on in the app config", () => {
  // Seeds are text, not project files, so type-aware rules are switched off; the cindro
  // rules and their severities still come from the real config.
  const eslint = new ESLint({ cwd: APP, overrideConfig: tseslint.configs.disableTypeChecked });
  const lint = async (file: string, code: string) => (await eslint.lintText(code, { filePath: resolve(APP, file) }))[0]?.messages ?? [];
  const config = async (file: string): Promise<Partial<Record<string, Linter.RuleEntry>>> =>
    ((await eslint.calculateConfigForFile(resolve(APP, file))) as { rules?: Record<string, Linter.RuleEntry> } | undefined)?.rules ?? {};

  for (const [rule, file, code] of SEEDED) {
    it(`a seeded ${rule} violation in ${file} fails lint`, async () => {
      const messages = await lint(file, code);
      expect(messages.map((m) => m.ruleId)).toContain(`cindro/${rule}`);
      expect(messages.find((m) => m.ruleId === `cindro/${rule}`)?.severity).toBe(2);
    }, 30_000);
  }

  it("seeds every rule of the plugin", () => {
    expect(new Set(SEEDED.map(([rule]) => `cindro/${rule}`))).toEqual(new Set(RULES));
  });

  it("is off for tests: no cindro rule applies to *.test.ts(x)", async () => {
    for (const file of ["src/ui/Card.test.tsx", "src/protocol/link/WsLink.test.ts", "tests/unit/seed.test.ts"]) {
      const rules = await config(file);
      for (const r of RULES) expect(severity(rules[r]), `${r} in ${file}`).toBe(0);
    }
    const messages = await lint(
      "src/ui/Card.test.tsx",
      'render(<Card><Button variant="primary">a</Button><Button variant="primary">b</Button><EmptyState title="Your session ended" /></Card>);\nconsole.log(token);\n',
    );
    expect(messages.filter((m) => m.ruleId?.startsWith("cindro/"))).toEqual([]);
  }, 30_000);

  it("checks .css.ts files for faint-on-raised but not for copy", async () => {
    const rules = await config("src/ui/ui.css.ts");
    expect(severity(rules["cindro/no-faint-on-raised"])).toBe(2);
    expect(severity(rules["cindro/glossary-copy"])).toBe(0);
    const messages = await lint(
      "src/ui/seed.css.ts",
      "export const a = style({ background: vars.color.s3, color: vars.color.faint });\nglobalStyle(\".x::after\", { content: '\"Session\"' });\n",
    );
    const ids = messages.map((m) => m.ruleId);
    expect(ids).toContain("cindro/no-faint-on-raised");
    expect(ids).not.toContain("cindro/glossary-copy");
  }, 30_000);

  it("checks copy only in src/copy and .tsx, and logs everywhere", async () => {
    expect(severity((await config("src/protocol/link/WsLink.ts"))["cindro/glossary-copy"])).toBe(0);
    expect(severity((await config("src/copy/strings.ts"))["cindro/glossary-copy"])).toBe(2);
    expect(severity((await config("src/screens/home/Home.tsx"))["cindro/glossary-copy"])).toBe(2);
    for (const file of ["src/protocol/link/WsLink.ts", "tests/contract/harness/jarvisd.ts", "tools/icons.ts", "tools/lint-rules/util.js"]) {
      expect(severity((await config(file))["cindro/no-secret-log"]), file).toBe(2);
    }
    // UI rules stay in src/.
    expect(severity((await config("tests/contract/harness/jarvisd.ts"))["cindro/no-link-in-components"])).toBe(0);
  }, 30_000);
});

describe("eslint-plugin-cindro meta", () => {
  it("names itself and carries the app version", () => {
    const pkg = JSON.parse(readFileSync(resolve(APP, "package.json"), "utf8")) as { version: string };
    expect(cindro.meta).toEqual({ name: "eslint-plugin-cindro", version: pkg.version });
  });
});
