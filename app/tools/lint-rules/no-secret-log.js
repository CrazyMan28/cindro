// @ts-check
/**
 * cindro/no-secret-log: never pass keys, tokens, seeds, signatures, proofs or codes to a logger
 * (ARCHITECTURE §4.7). Log `redact(x)` or leave it out.
 *
 * A logger call is any callee whose member chain names `console`, `logger` or `log` (also
 * `window.console.log`, `this.logger.warn`, `deps.log.info`, `console["log"]`) and ends in a
 * level, or a level destructured from one (`const { log } = console`). Secrets are found by
 * name, in values and in object keys, through `?.`, operators, ternaries, `satisfies`,
 * templates, arrays, objects and method calls on the secret (`token.slice(0, 6)`).
 */
import { appPath, isTest, lastName, propKey, unwrap } from "./util.js";

const LOGGERS = new Set(["console", "logger", "log"]);
const LEVELS = new Set(["log", "info", "warn", "error", "debug", "trace", "dir", "table", "assert", "group", "groupCollapsed", "fatal"]);
/** The last word of a name that makes it a secret (camelCase, snake_case or kebab words). */
const SECRET_WORDS = new Set([
  "token", "secret", "password", "passphrase", "seed", "sig", "signature", "pin", "proof", "b64",
  "authorization", "cookie", "bearer", "otp", "mnemonic",
]);

/** `recoveryPin` → ["recovery", "pin"]; `api_key` → ["api", "key"]; `seedB64` → ["seed", "b64"]. @param {string} name */
const words = (name) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());

/** @param {string} name */
export function isSecretName(name) {
  const w = words(name);
  const last = w[w.length - 1] ?? "";
  if (SECRET_WORDS.has(last)) return true;
  // *Key and *_key (apiKey, privateKey, secretKey, sessionKey, signingKey), but not publicKey.
  if (last === "key" && w.length > 1) return w[w.length - 2] !== "public";
  // pairCode / pair_code.
  return last === "code" && w[w.length - 2] === "pair";
}

/** @param {any} node @param {any[]} out @returns {any[]} every secret-named value or key inside node */
function findSecrets(node, out = []) {
  const n = unwrap(node);
  if (!n) return out;
  switch (n.type) {
    case "Identifier":
      if (isSecretName(n.name)) out.push(n);
      break;
    case "MemberExpression":
      if (isSecretName(lastName(n))) out.push(n);
      break;
    case "CallExpression": {
      // redact(x) is the way to log something sensitive.
      if (lastName(n.callee) === "redact") break;
      const c = unwrap(n.callee);
      if (c.type === "MemberExpression") findSecrets(c.object, out);
      for (const a of n.arguments) findSecrets(a, out);
      break;
    }
    case "TemplateLiteral":
      for (const e of n.expressions) findSecrets(e, out);
      break;
    case "BinaryExpression":
    case "LogicalExpression":
      findSecrets(n.left, out);
      findSecrets(n.right, out);
      break;
    case "ConditionalExpression":
      findSecrets(n.consequent, out);
      findSecrets(n.alternate, out);
      break;
    case "ObjectExpression":
      for (const p of n.properties) {
        if (p.type === "Property") {
          const key = propKey(p);
          if (key && !p.computed && isSecretName(key)) out.push(p);
          else findSecrets(p.value, out);
        } else findSecrets(p.argument, out);
      }
      break;
    case "ArrayExpression":
      for (const e of n.elements) findSecrets(e, out);
      break;
    case "SpreadElement":
    case "AwaitExpression":
    case "UnaryExpression":
      findSecrets(n.argument, out);
      break;
    default:
      break;
  }
  return out;
}

/** Names in a member chain: `window.console.log` → ["window", "console", "log"]. @param {any} node @returns {string[]} */
function chain(node) {
  const n = unwrap(node);
  if (!n) return [];
  if (n.type === "Identifier") return [n.name];
  if (n.type === "ThisExpression") return ["this"];
  if (n.type === "MemberExpression") {
    const prop = !n.computed && n.property.type === "Identifier" ? n.property.name : n.property.type === "Literal" ? String(n.property.value) : "";
    return [...chain(n.object), prop];
  }
  return [];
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
    if (isTest(appPath(context))) return {};
    /** Levels destructured from a logger: `const { log, warn: w } = console`. @type {Set<string>} */
    const destructured = new Set();

    /** @param {any} callee */
    const isLogger = (callee) => {
      const c = unwrap(callee);
      if (c?.type === "Identifier") return destructured.has(c.name);
      const names = chain(c);
      const level = names[names.length - 1] ?? "";
      return LEVELS.has(level) && names.slice(0, -1).some((n) => LOGGERS.has(n));
    };

    return {
      /** @param {any} node */
      VariableDeclarator(node) {
        if (node.id.type !== "ObjectPattern" || !chain(node.init).some((n) => LOGGERS.has(n))) return;
        for (const p of node.id.properties) {
          if (p.type === "Property" && LEVELS.has(propKey(p)) && p.value.type === "Identifier") destructured.add(p.value.name);
        }
      },
      /** @param {any} node */
      CallExpression(node) {
        if (!isLogger(node.callee)) return;
        for (const arg of node.arguments) {
          for (const hit of findSecrets(arg)) {
            const name = hit.type === "Property" ? propKey(hit) : lastName(hit);
            context.report({ node: hit, messageId: "secret", data: { name } });
          }
        }
      },
    };
  },
};

export default rule;
