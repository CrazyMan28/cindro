// @ts-check
/** cindro/no-raw-ids-in-simple: ids, fingerprints and hashes show only in Detailed (P.simple-detailed). */
import { insideDetailed, isDetailedFile, isTest, lastName, norm } from "./util.js";

const ID = /^(id|uuid|fp|fingerprint|hash|sha|seq)$|Id$|_id$|Uuid$|Fp$|_fp$|_hash$/;

/** @param {any} e @returns {any | undefined} */
function rawId(e) {
  if (e.type === "Identifier" || e.type === "MemberExpression") return ID.test(lastName(e)) ? e : undefined;
  if (e.type === "TemplateLiteral") return e.expressions.map(rawId).find(Boolean);
  return undefined;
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
    const file = norm(context.filename);
    if (!file.endsWith(".tsx") || isTest(file) || isDetailedFile(file)) return {};
    return {
      /** @param {any} node */
      JSXExpressionContainer(node) {
        const parent = node.parent?.type;
        if (parent !== "JSXElement" && parent !== "JSXFragment") return;
        const hit = rawId(node.expression);
        if (hit && !insideDetailed(node)) context.report({ node: hit, messageId: "raw", data: { name: lastName(hit) } });
      },
    };
  },
};

export default rule;
