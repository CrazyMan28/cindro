// @ts-check
/** cindro/one-primary-per-card: a card has at most one primary button (DESIGN.md §5). */
import { attrString, jsxName } from "./util.js";

const isCard = (/** @type {string} */ name) => /^(Card|[A-Z]\w*Card)$/.test(name);

/** @param {any} el */
const isPrimary = (el) =>
  jsxName(el.openingElement.name) === "Button" &&
  el.openingElement.attributes.some((/** @type {any} */ a) => a.type === "JSXAttribute" && a.name.name === "variant" && attrString(a) === "primary");

/** Primary buttons in a card, not counting nested cards. @param {any} el @returns {number} */
function countPrimary(el) {
  let n = 0;
  for (const child of el.children ?? []) {
    if (child.type === "JSXElement") {
      if (isCard(jsxName(child.openingElement.name))) continue;
      if (isPrimary(child)) n += 1;
      n += countPrimary(child);
    } else if (child.type === "JSXFragment") {
      n += countPrimary(child);
    }
  }
  return n;
}

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "One primary button per card." },
    messages: { many: "<{{name}}> has {{n}} primary buttons: keep one, make the rest secondary or quiet." },
    schema: [],
  },
  create(context) {
    return {
      /** @param {any} node */
      JSXElement(node) {
        const name = jsxName(node.openingElement.name);
        if (!isCard(name)) return;
        const n = countPrimary(node);
        if (n > 1) context.report({ node: node.openingElement, messageId: "many", data: { name, n: String(n) } });
      },
    };
  },
};

export default rule;
