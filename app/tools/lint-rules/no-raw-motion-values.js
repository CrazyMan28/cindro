// @ts-check
/** cindro/no-raw-motion-values: UI timing comes from the motion tokens (design/motion.ts), never literals. */
import { isTest, lastName, norm, numberOf, propKey } from "./util.js";

const MOTION_PROPS = new Set(["transition", "animate", "initial", "exit", "whileHover", "whileTap", "whileFocus", "whileInView", "whileDrag"]);
const TIMING = new Set(["duration", "delay", "endDelay", "stiffness", "damping", "mass", "bounce", "repeatDelay", "staggerChildren", "delayChildren", "visualDuration"]);
const TIMERS = new Set(["setTimeout", "setInterval"]);

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "No raw durations, delays, springs or curves in UI code." },
    messages: { raw: "Raw motion value: use ms(…) or a motion token from design/motion.ts." },
    schema: [],
  },
  create(context) {
    const file = norm(context.filename);
    if (!file.endsWith(".tsx") || isTest(file)) return {};

    /** @param {any} obj Report raw timing numbers and ease arrays in a motion object. */
    const checkObject = (obj) => {
      if (obj?.type !== "ObjectExpression") return;
      for (const p of obj.properties) {
        if (p.type !== "Property") continue;
        const key = propKey(p);
        const n = numberOf(p.value);
        if (TIMING.has(key) && n !== undefined && n !== 0) context.report({ node: p.value, messageId: "raw" });
        else if (key === "ease" && p.value.type === "ArrayExpression" && p.value.elements.every((/** @type {any} */ e) => numberOf(e) !== undefined))
          context.report({ node: p.value, messageId: "raw" });
        else checkObject(p.value);
      }
    };

    return {
      /** @param {any} node */
      JSXAttribute(node) {
        if (!MOTION_PROPS.has(String(node.name.name))) return;
        if (node.value?.type === "JSXExpressionContainer") checkObject(node.value.expression);
      },
      /** @param {any} node */
      CallExpression(node) {
        const name = lastName(node.callee);
        if (TIMERS.has(name)) {
          const n = numberOf(node.arguments[1]);
          if (n !== undefined && n > 0) context.report({ node: node.arguments[1], messageId: "raw" });
          return;
        }
        if (name === "animate" && node.callee.type === "MemberExpression") {
          const opts = node.arguments[1];
          const n = numberOf(opts);
          if (n !== undefined && n > 0) context.report({ node: opts, messageId: "raw" });
          else checkObject(opts);
        }
      },
    };
  },
};

export default rule;
