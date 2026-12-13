// @ts-check
/**
 * cindro/no-raw-ids-in-simple: ids, fingerprints and hashes show only in Detailed
 * (P.simple-detailed). Checks JSX children and the visible attributes (title, aria-label,
 * label), through `?.`, operators, ternaries, template literals, string methods (`.slice`,
 * `.toString`…) and `String()`. A route or URL hash (`tab.hash`, `location.hash`) is not an id.
 */
import { appPath, insideDetailed, isDetailedFile, isTest, lastName, unwrap } from "./util.js";

const ID = /^(id|uuid|fp|fingerprint|hash|sha|seq)$|Id$|_id$|Uuid$|Fp$|_fp$|_hash$/;
/** Objects whose `.hash` is a route or URL fragment. */
const URLISH = /(tab|location|url)$/i;
/** Methods that return the same text, cut or re-cased. */
const STRING_METHODS = new Set(["slice", "substring", "substr", "toString", "toUpperCase", "toLowerCase", "padStart", "padEnd", "trim", "trimStart", "trimEnd", "at", "concat", "replace", "replaceAll"]);
const VISIBLE = new Set(["title", "aria-label", "label"]);

/** @param {any} e @returns {any | undefined} the raw id shown by this expression */
function rawId(e) {
  const n = unwrap(e);
  if (!n) return undefined;
  switch (n.type) {
    case "Identifier":
      return ID.test(n.name) ? n : undefined;
    case "MemberExpression": {
      const name = lastName(n);
      if (!ID.test(name)) return undefined;
      if (name === "hash" && URLISH.test(lastName(unwrap(n.object)))) return undefined;
      return n;
    }
    case "TemplateLiteral":
      return n.expressions.map(rawId).find(Boolean);
    case "BinaryExpression":
    case "LogicalExpression":
      return rawId(n.left) ?? rawId(n.right);
    case "ConditionalExpression":
      return rawId(n.consequent) ?? rawId(n.alternate);
    case "CallExpression": {
      const c = unwrap(n.callee);
      if (c.type === "Identifier" && c.name === "String") return rawId(n.arguments[0]);
      if (c.type === "MemberExpression" && !c.computed && STRING_METHODS.has(lastName(c))) return rawId(c.object);
      return undefined;
    }
    default:
      return undefined;
  }
}

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "No raw ids in Simple mode." },
    messages: { raw: "`{{name}}` is a raw id: show a name, or put it inside <Detailed>." },
    schema: [],
  },
  create(context) {
    const file = appPath(context);
    if (!file.endsWith(".tsx") || isTest(file) || isDetailedFile(file)) return {};
    /** @param {any} expr */
    const check = (expr) => {
      const hit = rawId(expr);
      if (hit && !insideDetailed(expr)) context.report({ node: hit, messageId: "raw", data: { name: lastName(hit) } });
    };
    return {
      /** @param {any} node */
      JSXExpressionContainer(node) {
        const parent = node.parent?.type;
        if (parent === "JSXElement" || parent === "JSXFragment") check(node.expression);
        else if (parent === "JSXAttribute" && VISIBLE.has(String(node.parent.name.name))) check(node.expression);
      },
    };
  },
};

export default rule;
