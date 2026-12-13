// @ts-check
/**
 * cindro/empty-state-action: EmptyState and ErrorState always offer a way forward
 * (DESIGN.md §0 rule 4, §5; X10). The `action` prop is written out: a spread does not count,
 * and `undefined`, `null`, `false` or `void 0` is no action. Simple aliases
 * (`const E = EmptyState`) are followed.
 */
import { aliases, appPath, isTest, jsxName, unwrap } from "./util.js";

const STATES = new Set(["EmptyState", "ErrorState"]);

/** @param {any} e An `action={…}` expression that gives no action. */
const isNoAction = (e) => {
  const n = unwrap(e);
  if (!n || n.type === "JSXEmptyExpression") return true;
  if (n.type === "Identifier" && n.name === "undefined") return true;
  if (n.type === "Literal" && (n.value === null || n.value === false)) return true;
  return n.type === "UnaryExpression" && n.operator === "void";
};

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "EmptyState and ErrorState need an action." },
    messages: { missing: "<{{name}}> needs an `action`: every empty or error state has a way forward." },
    schema: [],
  },
  create(context) {
    if (isTest(appPath(context))) return {};
    /** @type {(name: string) => string} */
    let real = (n) => n;
    return {
      Program() {
        real = aliases(context.sourceCode);
      },
      /** @param {any} node */
      JSXOpeningElement(node) {
        const name = real(jsxName(node.name));
        if (!STATES.has(name)) return;
        const action = node.attributes.find((/** @type {any} */ a) => a.type === "JSXAttribute" && a.name.name === "action");
        const value = action?.value;
        const missing = !action || !value || (value.type === "JSXExpressionContainer" && isNoAction(value.expression));
        if (missing) context.report({ node, messageId: "missing", data: { name } });
      },
    };
  },
};

export default rule;
