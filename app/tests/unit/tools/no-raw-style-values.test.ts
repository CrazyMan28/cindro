import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import rule from "../../../tools/lint-rules/no-raw-style-values.js";

// RuleTester drives vitest's describe/it.
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { ecmaVersion: 2022, sourceType: "module" } });
const CURVE = 'export const c = "cubic-bezier(0.2, 0.8, 0.2, 1)";';
const CURVE_TEMPLATE = "export const f = (n) => `cubic-bezier(${n})`;";

tester.run("cindro/no-raw-style-values", rule, {
  valid: [
    // The one formatter for curve numbers and its test are exempt.
    { code: CURVE, filename: "/repo/app/src/design/cssCurve.ts" },
    { code: CURVE_TEMPLATE, filename: "/repo/app/src/design/cssCurve.ts" },
    { code: CURVE, filename: "/repo/app/src/design/cssCurve.test.ts" },
    { code: CURVE, filename: "C:\\repo\\app\\src\\design\\cssCurve.ts" },
    // Generated tokens are exempt.
    { code: 'export const bg = "#14110d";', filename: "/repo/app/src/design/tokens.ts" },
    // Ordinary text is fine.
    { code: 'export const s = "Ready in a moment";', filename: "/repo/app/src/face/Face.tsx" },
    { code: "export const r = /^cubic-bezier\\((.*)\\)$/;", filename: "/repo/app/src/face/faceMath.test.ts" },
    // Every cindro rule skips tests: they assert on raw values.
    { code: 'export const c = "#ff00aa";', filename: "/repo/app/src/ui/Button.test.tsx" },
    { code: 'export const d = "250ms";', filename: "C:\\repo\\app\\src\\ui\\Button.test.tsx" },
  ],
  invalid: [
    { code: CURVE, filename: "/repo/app/src/face/face.css.ts", errors: [{ messageId: "curve" }] },
    { code: CURVE_TEMPLATE, filename: "/repo/app/src/face/Face.tsx", errors: [{ messageId: "curve" }] },
    // A file merely named like the formatter elsewhere is not exempt.
    { code: CURVE, filename: "/repo/app/src/face/cssCurve.ts", errors: [{ messageId: "curve" }] },
    { code: CURVE, filename: "/repo/app/src/design/cssCurve.helper.ts", errors: [{ messageId: "curve" }] },
    { code: 'export const c = "#ff00aa";', filename: "/repo/app/src/face/face.css.ts", errors: [{ messageId: "hex" }] },
    { code: 'export const c = "rgba(0, 0, 0, .5)";', filename: "/repo/app/src/face/face.css.ts", errors: [{ messageId: "rgb" }] },
    { code: 'export const d = "250ms";', filename: "/repo/app/src/face/face.css.ts", errors: [{ messageId: "duration" }] },
  ],
});
