import rule from "../../../../tools/lint-rules/no-faint-on-raised.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/screens/home/home.css.ts`;
const raised = { messageId: "raised" };

tester.run("cindro/no-faint-on-raised", rule, {
  valid: [
    { code: "style({ background: vars.color.s1, color: vars.color.faint })", filename: f },
    { code: "style({ background: vars.color.bg, color: vars.color.faint })", filename: f },
    { code: "style({ background: vars.color.s3, color: vars.color.mut })", filename: f },
    { code: "style({ color: vars.color.faint })", filename: f },
    { code: 'style({ background: vars.color.s2, selectors: { "& small": { color: vars.color.faint } } })', filename: f },
    // §4.1 restricts faint text only: a faint border on s3 is fine.
    { code: "style({ background: vars.color.s3, borderColor: vars.color.faint })", filename: f },
    // The nearest declared surface wins: a child well on s1 inside an s3 card.
    { code: 'style({ background: vars.color.s3, selectors: { "& .well": { background: vars.color.s1, color: vars.color.faint } } })', filename: f },
    // A hover that sets its own text colour does not inherit faint.
    { code: 'style({ background: vars.color.s2, color: vars.color.faint, selectors: { "&:hover": { background: vars.color.s4, color: vars.color.mut } } })', filename: f },
    { code: "recipe({ base: { background: vars.color.s1 }, variants: { tone: { meta: { color: vars.color.faint } } } })", filename: f },
    { code: 'style({ background: "var(--s2)", color: "var(--faint)" })', filename: f },
    { code: "const { s1, faint } = vars.color; style({ background: s1, color: faint });", filename: f },
    // Tests are not checked.
    { code: "style({ background: vars.color.s3, color: vars.color.faint })", filename: `${SRC}/ui/x.test.ts` },
  ],
  invalid: [
    { code: "style({ background: vars.color.s3, color: vars.color.faint })", filename: f, errors: [raised] },
    { code: "style({ backgroundColor: vars.color.s4, color: vars.color.faint })", filename: f, errors: [raised] },
    { code: 'style({ background: vars.color.s4, selectors: { "& small": { color: vars.color.faint } } })', filename: f, errors: [raised] },
    // Faint sits only on bg, s1 and s2: every other fill fails.
    { code: "style({ background: vars.color.s4Hover, color: vars.color.faint })", filename: f, errors: [raised] },
    { code: "style({ background: vars.color.terraDim, color: vars.color.faint })", filename: f, errors: [raised] },
    { code: "style({ backgroundColor: vars.color.amberDim, color: vars.color.faint })", filename: f, errors: [raised] },
    // A hover or nested state of the same style that raises the fill.
    { code: 'style({ background: vars.color.s2, color: vars.color.faint, selectors: { "&:hover": { background: vars.color.s4 } } })', filename: f, errors: [raised] },
    // styleVariants and recipe (variants against base, both ways).
    { code: "styleVariants({ meta: { background: vars.color.s3, color: vars.color.faint } })", filename: f, errors: [raised] },
    { code: "recipe({ base: { background: vars.color.s3 }, variants: { tone: { meta: { color: vars.color.faint } } } })", filename: f, errors: [raised] },
    { code: "recipe({ base: { color: vars.color.faint }, variants: { raised: { true: { background: vars.color.s4 } } } })", filename: f, errors: [raised] },
    // Destructured tokens and var(--…) strings.
    { code: "const { s3, faint } = vars.color; style({ background: s3, color: faint });", filename: f, errors: [raised] },
    { code: 'style({ background: vars.color.s3, color: "var(--faint)" })', filename: f, errors: [raised] },
    { code: 'style({ background: "var(--s4)", color: vars.color.faint })', filename: f, errors: [raised] },
    // Inline styles in components.
    { code: "<p style={{ background: vars.color.s3, color: vars.color.faint }} />", filename: `${SRC}/screens/home/Home.tsx`, errors: [raised] },
    { code: "style({ background: vars.color.s3, color: vars.color.faint })", filename: "C:\\repo\\app\\src\\ui\\ui.css.ts", errors: [raised] },
  ],
});
