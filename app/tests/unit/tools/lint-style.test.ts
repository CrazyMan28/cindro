import { RuleTester } from "eslint";
import stylelint from "stylelint";
import { describe, expect, it } from "vitest";
import rule from "../../../tools/lint-rules/no-raw-style-values.js";
import stylelintConfig from "../../../stylelint.config.js";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { ecmaVersion: 2024, sourceType: "module" } });

tester.run("cindro/no-raw-style-values", rule, {
  valid: [
    { code: 'const c = vars.color.bg;', filename: "src/ui/Button.css.ts" },
    { code: 'export const t = { bg: "#000000", fast: "150ms" };', filename: "src/design/tokens.ts" },
    { code: 'const label = "Step #1";', filename: "src/ui/NextLane.tsx" },
    { code: 'const id = "#root";', filename: "src/main.tsx" },
  ],
  invalid: [
    { code: 'const c = "#ff5a5f";', filename: "src/ui/Button.css.ts", errors: [{ messageId: "hex" }] },
    { code: 'const c = "#fff";', filename: "src/ui/Button.tsx", errors: [{ messageId: "hex" }] },
    { code: 'const t = "opacity 150ms";', filename: "src/ui/Button.css.ts", errors: [{ messageId: "duration" }] },
    { code: 'const t = `all 0.3s`;', filename: "src/ui/Button.css.ts", errors: [{ messageId: "duration" }] },
    { code: 'const e = "cubic-bezier(.2,.8,.2,1)";', filename: "src/ui/x.ts", errors: [{ messageId: "curve" }] },
    { code: 'const c = "rgba(0, 0, 0, .5)";', filename: "src/ui/x.css.ts", errors: [{ messageId: "rgb" }] },
  ],
});

describe("stylelint", () => {
  const lint = (code: string, codeFilename: string) =>
    stylelint.lint({ code, codeFilename, config: stylelintConfig });

  it("refuses raw hex in plain CSS", async () => {
    const r = await lint("a { color: #fff; }\n", "src/ui/x.css");
    expect(r.errored).toBe(true);
  });

  it("allows the generated tokens.css", async () => {
    const r = await lint(":root { --bg: #000000; }\n", "src/design/tokens.css");
    expect(r.errored).toBe(false);
  });
});
