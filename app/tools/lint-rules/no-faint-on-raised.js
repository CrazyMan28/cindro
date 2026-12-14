// @ts-check
/** cindro/no-faint-on-raised: `faint` text only on bg/s1/s2, never on the raised s3/s4 (DESIGN.md §4.1). */
import { lastName, propKey } from "./util.js";

const RAISED = new Set(["s3", "s4"]);

/** @param {any} obj */
const raisedBackground = (obj) =>
  obj.properties.some(
    (/** @type {any} */ p) => (propKey(p) === "background" || propKey(p) === "backgroundColor") && RAISED.has(lastName(p.value)),
  );

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "No faint colour on raised surfaces (s3/s4)." },
    messages: { raised: "`faint` fails contrast on s3/s4: use `mut` here (DESIGN.md §4.1)." },
    schema: [],
  },
  create(context) {
    return {
      /** @param {any} node */
      MemberExpression(node) {
        if (lastName(node) !== "faint" || node.parent?.type === "MemberExpression") return;
        for (let p = node.parent; p && p.type !== "CallExpression"; p = p.parent) {
          if (p.type === "ObjectExpression" && raisedBackground(p)) {
            context.report({ node, messageId: "raised" });
            return;
          }
        }
      },
    };
  },
};

export default rule;
