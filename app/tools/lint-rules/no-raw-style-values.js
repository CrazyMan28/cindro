// @ts-check
/**
 * cindro/no-raw-style-values: colours, durations and curves come from design tokens
 * (src/design/tokens.*, generated), never from literals in app code (DESIGN.md §4, ARCHITECTURE §6.1).
 */
import { appPath, isTest } from "./util.js";

const HEX = /(^|[\s,(:'"])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
const DURATION = /(^|[\s,(])\d*\.?\d+m?s\b/;
const CURVE = /cubic-bezier\(/;
const RGB = /\brgba?\(/;

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "No raw colours, durations or curves outside the generated design tokens." },
    messages: {
      hex: "Raw hex colour: use a design token (vars.color.* / vars.semantic.*).",
      rgb: "Raw rgb()/rgba() colour: use a design token.",
      duration: "Raw duration: use vars.duration.* or design/motion.ts.",
      curve: "Raw cubic-bezier: use vars.curve.* or design/motion.ts ease.",
    },
    schema: [],
  },
  create(context) {
    const file = context.filename.replace(/\\/g, "/");
    // Tests assert on raw values (every cindro rule skips them).
    if (isTest(appPath(context))) return {};
    if (/\/design\/tokens\.(ts|css)$/.test(file) || /(^|\/)src\/design\/tokens\./.test(file)) return {};
    // The one formatter that turns token or face-spec curve numbers into CSS text.
    if (/(^|\/)src\/design\/cssCurve(\.test)?\.ts$/.test(file)) return {};
    /** @param {import("estree").Node} node @param {string} text */
    const check = (node, text) => {
      if (HEX.test(text)) context.report({ node, messageId: "hex" });
      else if (RGB.test(text)) context.report({ node, messageId: "rgb" });
      else if (CURVE.test(text)) context.report({ node, messageId: "curve" });
      else if (DURATION.test(text)) context.report({ node, messageId: "duration" });
    };
    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateLiteral(node) {
        for (const q of node.quasis) check(node, q.value.cooked ?? q.value.raw);
      },
    };
  },
};

export default rule;
