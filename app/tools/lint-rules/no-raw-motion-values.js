// @ts-check
/**
 * cindro/no-raw-motion-values: UI timing comes from tokens, never literals. Motion uses
 * design/motion.ts (ms(), seconds(), motion.*, springs, stagger()); other timers (debounces,
 * native pushes) use wait() over the timing tokens in app/design/tokens.json. Components never
 * call setInterval: timers subscribe to the shared clock (ARCHITECTURE §5.1).
 *
 * Runs on .tsx under src/, and on .ts in ui/, screens/, cards/ and face/ (hooks and helpers next
 * to components). Same-file consts are followed (`const t = { duration: 0.3 }`).
 */
import { appPath, constInit, isTest, lastName, numberOf, propKey, unwrap } from "./util.js";

const MOTION_PROPS = new Set(["transition", "animate", "initial", "exit", "variants", "whileHover", "whileTap", "whileFocus", "whileInView", "whileDrag"]);
const TIMING = new Set(["duration", "delay", "endDelay", "stiffness", "damping", "mass", "bounce", "repeatDelay", "staggerChildren", "delayChildren", "visualDuration", "restDelta", "restSpeed"]);
const UI_TS = /^src\/(ui|screens|cards|face)\/.*\.ts$/;

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "No raw durations, delays, springs or curves in UI code; no setInterval in components." },
    messages: {
      raw: "Raw motion or timer value: use ms(…) or a motion token from design/motion.ts; for a debounce or push, wait(…) (timing tokens in app/design/tokens.json).",
      interval: "Components never call setInterval: subscribe to the shared clock (store/clock.ts, ARCHITECTURE §5.1).",
    },
    schema: [],
  },
  create(context) {
    const file = appPath(context);
    if (isTest(file) || !(/^src\/.*\.tsx$/.test(file) || UI_TS.test(file))) return {};

    /** Follow a same-file const to its value. @param {any} node */
    const resolve = (node) => {
      const n = unwrap(node);
      return n?.type === "Identifier" ? (unwrap(constInit(context, n)) ?? n) : n;
    };
    /** A raw, non-zero number (a literal or a const holding one). @param {any} node */
    const rawNumber = (node) => {
      const n = numberOf(resolve(node));
      return n !== undefined && n !== 0;
    };

    /** Report raw timing numbers, curves and named easings in a motion object. @param {any} node @param {Set<any>} seen */
    const checkObject = (node, seen = new Set()) => {
      const obj = resolve(node);
      if (obj?.type !== "ObjectExpression" || seen.has(obj)) return;
      seen.add(obj);
      for (const p of obj.properties) {
        if (p.type !== "Property") continue;
        const key = propKey(p);
        const value = resolve(p.value);
        if (TIMING.has(key) && rawNumber(p.value)) context.report({ node: p.value, messageId: "raw" });
        else if (TIMING.has(key) && value?.type === "CallExpression" && lastName(value.callee) === "stagger" && rawNumber(value.arguments[0]))
          context.report({ node: value.arguments[0], messageId: "raw" });
        else if (key === "ease" && value?.type === "ArrayExpression" && value.elements.every((/** @type {any} */ e) => numberOf(e) !== undefined))
          context.report({ node: p.value, messageId: "raw" });
        else if (key === "ease" && value?.type === "Literal" && typeof value.value === "string") context.report({ node: p.value, messageId: "raw" });
        else checkObject(p.value, seen);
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
        if (name === "setInterval") {
          context.report({ node, messageId: "interval" });
          return;
        }
        if (name === "setTimeout") {
          if (rawNumber(node.arguments[1])) context.report({ node: node.arguments[1], messageId: "raw" });
          return;
        }
        if (name === "animate" && node.callee.type === "MemberExpression") {
          // el.animate(keyframes, options | ms)
          const opts = node.arguments[1];
          if (rawNumber(opts)) context.report({ node: opts, messageId: "raw" });
          else checkObject(opts);
          return;
        }
        if (name === "animate" || name === "useSpring" || name === "useAnimate" || name === "spring") {
          // motion's animate(el, keyframes, options) / animate(value, target, options), useSpring(v, options)
          for (const a of node.arguments.slice(1)) checkObject(a);
        }
      },
    };
  },
};

export default rule;
