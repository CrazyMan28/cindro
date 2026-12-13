// @ts-check
/** cindro/empty-state-action: EmptyState and ErrorState always offer a way forward (DESIGN.md §5, X10). */
import { isTest, jsxName, norm } from "./util.js";

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "EmptyState and ErrorState need an action." },
    messages: { missing: "<{{name}}> needs an `action`: every empty or error state has a way forward." },
    schema: [],
  },
  create(context) {
    if (isTest(norm(context.filename))) return {};
    return {
      /** @param {any} node */
      JSXOpeningElement(node) {
        const name = jsxName(node.name);
        if (name !== "EmptyState" && name !== "ErrorState") return;
        if (node.attributes.some((/** @type {any} */ a) => a.type === "JSXSpreadAttribute")) return;
        const action = node.attributes.find((/** @type {any} */ a) => a.type === "JSXAttribute" && a.name.name === "action");
        const e = action?.value?.type === "JSXExpressionContainer" ? action.value.expression : undefined;
        const empty =
          !action ||
          !action.value ||
          (e && ((e.type === "Identifier" && e.name === "undefined") || (e.type === "Literal" && e.value === null)));
        if (empty) context.report({ node, messageId: "missing", data: { name } });
      },
    };
  },
};

export default rule;
