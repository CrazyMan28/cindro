import { ESLint } from "eslint";
import { resolve } from "node:path";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

const APP = resolve(__dirname, "../../../..");

/** One seeded violation per rule, linted with the app's real config: each must fail. */
const SEEDED: Record<string, { file: string; code: string }> = {
  "empty-state-action": { file: "src/seed/A.tsx", code: 'export const A = () => <EmptyState title="x" />;\n' },
  "glossary-copy": { file: "src/copy/seed.ts", code: 'export const s = "Your session ended";\n' },
  "no-faint-on-raised": { file: "src/seed/a.css.ts", code: "export const a = style({ background: vars.color.s3, color: vars.color.faint });\n" },
  "no-secret-log": { file: "src/seed/log.ts", code: "export const f = (token: string) => { console.log(token); };\n" },
  "one-primary-per-card": {
    file: "src/seed/C.tsx",
    code: 'export const C = () => <Card><Button variant="primary">a</Button><Button variant="primary">b</Button></Card>;\n',
  },
  "no-raw-ids-in-simple": { file: "src/seed/D.tsx", code: "export const D = (d: { device_id: string }) => <li>{d.device_id}</li>;\n" },
  "no-raw-motion-values": { file: "src/seed/M.tsx", code: "export const M = (f: () => void) => setTimeout(f, 300);\n" },
  "no-link-in-components": { file: "src/seed/L.tsx", code: 'export const L = () => fetch("/x");\n' },
};

describe("eslint-plugin-cindro is on in the app config", () => {
  // Seeds are text, not project files, so type-aware rules are switched off; the cindro
  // rules and their severities still come from the real config.
  const eslint = new ESLint({ cwd: APP, overrideConfig: tseslint.configs.disableTypeChecked });
  for (const [rule, seed] of Object.entries(SEEDED)) {
    it(`a seeded ${rule} violation fails lint`, async () => {
      const [result] = await eslint.lintText(seed.code, { filePath: resolve(APP, seed.file) });
      const ids = (result?.messages ?? []).map((m) => m.ruleId);
      expect(ids).toContain(`cindro/${rule}`);
      expect(result?.messages.find((m) => m.ruleId === `cindro/${rule}`)?.severity).toBe(2);
    }, 30_000);
  }
});
