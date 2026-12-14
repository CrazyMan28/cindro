// @ts-check
/** cindro/no-secret-log: never pass keys, tokens, seeds, signatures or codes to a logger. */
import { lastName } from "./util.js";

const LOGGERS = new Set(["console", "logger", "log"]);
const LEVELS = new Set(["log", "info", "warn", "error", "debug", "trace"]);
const SECRET =
  /^(token|secret|password|passphrase|seed|sig|signature|pin|api_?key|private_?key|pair_?code)$|(Token|Secret|Password|Passphrase|Seed|Sig|Signature|Pin|ApiKey|PrivateKey|PairCode)$|_(token|secret|password|key)$/i;

/** @param {any} node @returns {any | undefined} the first secret-named value inside node */
function findSecret(node) {
  if (!node) return undefined;
  switch (node.type) {
    case "Identifier":
    case "MemberExpression": {
      // tokenSource and pin.fp are not secrets: only the final name counts.
      const n = lastName(node);
      return n && SECRET.test(n) && n !== "tokenSource" ? node : undefined;
    }
    case "CallExpression":
      // redact(x) is the way to log something sensitive.
      return lastName(node.callee) === "redact" ? undefined : node.arguments.map(findSecret).find(Boolean);
    case "TemplateLiteral":
      return node.expressions.map(findSecret).find(Boolean);
    case "BinaryExpression":
    case "LogicalExpression":
      return findSecret(node.left) ?? findSecret(node.right);
    case "ObjectExpression":
      return node.properties.map((/** @type {any} */ p) => (p.type === "Property" ? findSecret(p.value) : findSecret(p.argument))).find(Boolean);
    case "ArrayExpression":
      return node.elements.map(findSecret).find(Boolean);
    case "SpreadElement":
    case "TSAsExpression":
    case "TSNonNullExpression":
      return findSecret(node.argument ?? node.expression);
    default:
      return undefined;
  }
}

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "No secrets in logs." },
    messages: { secret: "Don't log `{{name}}`: it may be a secret. Log redact(…) or leave it out." },
    schema: [],
  },
  create(context) {
    return {
      /** @param {any} node */
      CallExpression(node) {
        const c = node.callee;
        if (c.type !== "MemberExpression" || c.object.type !== "Identifier") return;
        if (!LOGGERS.has(c.object.name) || !LEVELS.has(lastName(c))) return;
        for (const arg of node.arguments) {
          const hit = findSecret(arg);
          if (hit) {
            context.report({ node: hit, messageId: "secret", data: { name: lastName(hit) } });
            return;
          }
        }
      },
    };
  },
};

export default rule;
