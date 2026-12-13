import rule from "../../../../tools/lint-rules/no-faint-on-raised.js";
import { SRC, tester } from "./tester";

const f = `${SRC}/screens/home/home.css.ts`;

tester.run("cindro/no-faint-on-raised", rule, {
  valid: [
    { code: "style({ background: vars.color.s1, color: vars.color.faint })", filename: f },
    { code: "style({ background: vars.color.s3, color: vars.color.mut })", filename: f },
    { code: "style({ color: vars.color.faint })", filename: f },
    { code: 'style({ background: vars.color.s2, selectors: { "& small": { color: vars.color.faint } } })', filename: f },
  ],
  invalid: [
    { code: "style({ background: vars.color.s3, color: vars.color.faint })", filename: f, errors: [{ messageId: "raised" }] },
    { code: "style({ backgroundColor: vars.color.s4, color: vars.color.faint })", filename: f, errors: [{ messageId: "raised" }] },
    {
      code: 'style({ background: vars.color.s4, selectors: { "& small": { color: vars.color.faint } } })',
      filename: f,
      errors: [{ messageId: "raised" }],
    },
    { code: "style({ background: vars.color.s3, borderColor: vars.color.faint })", filename: f, errors: [{ messageId: "raised" }] },
  ],
});
