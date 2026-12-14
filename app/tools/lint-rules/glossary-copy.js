// @ts-check
/**
 * cindro/glossary-copy: user-facing strings use plain words (DESIGN.md §9) and never send the
 * user off to do it by hand (P.no-dead-ends, DESIGN.md §0 rule 4).
 *
 * Checks, outside tests and Detailed-only places:
 * - src/copy/: every string value (not keys, imports, types, z.literal(), switch cases or
 *   lookups by key, and not inside `detailed:` or `const detailed`);
 * - .tsx under src/: JSX text; strings in JSX expressions and in the visible props (see
 *   VISIBLE), through ternaries, `&&`/`||`/`??`, template literals and arrays; and the text
 *   keys (TEXT_KEYS) of object literals, e.g. `{ label: "…" }`.
 *
 * The words, their shown words and the allowed phrases come from src/copy/glossary.json, the
 * one source shared with src/copy/glossary.ts.
 */
import { readFileSync } from "node:fs";
import { appPath, insideDetailed, isDetailedFile, isTest, propKey } from "./util.js";

/** @type {{ rows: { banned: string[]; shown: string }[]; allow: { phrase: string; pattern: string }[] }} */
const data = JSON.parse(readFileSync(new URL("../../src/copy/glossary.json", import.meta.url), "utf8"));

/** Internal word → shown word. */
export const SHOWN = Object.fromEntries(data.rows.flatMap((r) => r.banned.map((b) => [b, r.shown])));
export const BANNED = Object.keys(SHOWN);

const escape = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Words joined by spaces or hyphens (any run, line breaks too); the last word plural too. @param {string} term */
function termPattern(term) {
  const words = term.split(/[\s-]+/).map(escape);
  const last = words.pop() ?? "";
  const plural = /y$/.test(last) ? `${last.slice(0, -1)}(?:y|ies)` : /(s|x|ch|sh)$/.test(last) ? `${last}(?:es)?` : `${last}s?`;
  return [...words, plural].join("[\\s-]+");
}

const EDGE_BEFORE = "(?<![\\p{L}\\p{N}_])";
const EDGE_AFTER = "(?![\\p{L}\\p{N}_])";
// Longest first, so "mcp server" wins over "mcp".
const ORDERED = [...BANNED].sort((a, b) => b.length - a.length);
const TERMS = new RegExp(`${EDGE_BEFORE}(?:${ORDERED.map((t) => `(${termPattern(t)})`).join("|")})${EDGE_AFTER}`, "giu");
const ALLOWED = new RegExp(`${EDGE_BEFORE}(?:${data.allow.map((a) => a.pattern).join("|")})${EDGE_AFTER}`, "giu");

/** Phrases that send the user off to do it by hand. The fix is an action in place. */
const DEAD_ENDS = new RegExp(
  `${EDGE_BEFORE}(?:${[
    "run (?:this|the|that|these|a) commands?",
    "type (?:this|the) commands?",
    "open (?:a|the|your) terminal",
    "(?:in|into) (?:a|the|your) terminal",
    "from the command line",
    "go to settings",
  ]
    .map((p) => p.replace(/ /g, "\\s+"))
    .join("|")})${EDGE_AFTER}`,
  "giu",
);

/** Props whose strings the user sees, on HTML elements and on the app's own components (src/ui). */
const VISIBLE = new Set([
  "title", "label", "aria-label", "aria-description", "aria-valuetext", "placeholder", "alt",
  "footnote", "tooltip", "description", "what", "why", "body", "effect", "panel", "parts",
]);
/** Object keys that hold visible text (`action={{ label }}`, `steps={[{ label }]}`, menu items). */
const TEXT_KEYS = new Set(["label", "title", "what", "why", "body", "effect", "description", "placeholder", "footnote", "tooltip"]);

/** @param {any} node Inside `detailed: {...}` or `const detailed = ...`. */
function inDetailedCopy(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === "Property" && propKey(p) === "detailed") return true;
    if (p.type === "VariableDeclarator" && p.id.type === "Identifier" && p.id.name === "detailed") return true;
  }
  return false;
}

/** @param {any} node `z.literal("x")` / `literal("x")`: a schema value, not copy. */
const isLiteralSchemaArg = (node) => {
  const p = node.parent;
  if (p?.type !== "CallExpression" || !p.arguments.includes(node)) return false;
  const c = p.callee;
  return (c.type === "Identifier" && c.name === "literal") || (c.type === "MemberExpression" && !c.computed && c.property.name === "literal");
};

/**
 * The string nodes an expression can evaluate to: literals, template literals, both branches
 * of a ternary, both sides of a logical, array elements. Objects are left to the Property check.
 * @param {any} e @param {any[]} out @returns {any[]}
 */
function strings(e, out = []) {
  if (!e) return out;
  switch (e.type) {
    case "Literal":
      if (typeof e.value === "string") out.push(e);
      break;
    case "TemplateLiteral":
      out.push(e);
      break;
    case "ConditionalExpression":
      strings(e.consequent, out);
      strings(e.alternate, out);
      break;
    case "LogicalExpression":
      strings(e.left, out);
      strings(e.right, out);
      break;
    case "ArrayExpression":
      for (const el of e.elements) strings(el, out);
      break;
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
      strings(e.expression, out);
      break;
    case "JSXExpressionContainer":
      strings(e.expression, out);
      break;
    default:
      break;
  }
  return out;
}

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "suggestion",
    docs: { description: "Plain words in user-facing copy, and no dead ends (DESIGN.md §9, §0 rule 4)." },
    messages: {
      banned: 'Say "{{shown}}", not "{{term}}" (DESIGN.md §9 plain words).',
      deadEnd: '"{{phrase}}" is a dead end: put the action in place (a button that does it) and say so (DESIGN.md §0 rule 4).',
    },
    schema: [],
  },
  create(context) {
    const file = appPath(context);
    if (isTest(file) || isDetailedFile(file) || /\.css\.ts$/.test(file)) return {};
    const copyFile = /^src\/copy\//.test(file) && !/^src\/copy\/glossary\.(ts|json)$/.test(file);
    const jsxFile = /^src\/.*\.tsx$/.test(file);
    if (!copyFile && !jsxFile) return {};

    /** @param {any} node @param {string} raw Report every banned word and dead end in the text. */
    const checkText = (node, raw) => {
      // Allowed phrases are blanked out first, so an allowed phrase never reads as its banned word.
      const text = raw.replace(ALLOWED, (m) => " ".repeat(m.length));
      for (const m of text.matchAll(TERMS)) {
        const i = m.slice(1).findIndex((g) => g !== undefined);
        const base = ORDERED[i] ?? "";
        context.report({ node, messageId: "banned", data: { term: m[0].toLowerCase().replace(/\s+/g, " "), shown: SHOWN[base] ?? "" } });
      }
      for (const m of raw.matchAll(DEAD_ENDS)) context.report({ node, messageId: "deadEnd", data: { phrase: m[0].replace(/\s+/g, " ") } });
    };

    /** @param {any} node A Literal or TemplateLiteral. */
    const checkString = (node) => {
      if (node.type === "Literal") checkText(node, node.value);
      else for (const q of node.quasis) checkText(node, q.value.cooked ?? q.value.raw);
    };

    if (copyFile) {
      /** @param {any} node A string in copy that is a value (not a key, import, type, schema literal or lookup). */
      const isCopyValue = (node) => {
        const p = node.parent;
        if (p?.type === "Property" && p.key === node) return false;
        if (p?.type === "ImportDeclaration" || p?.type === "ExportAllDeclaration" || p?.type === "ExportNamedDeclaration" || p?.type === "ImportExpression") return false;
        if (p?.type === "TSLiteralType" || p?.type === "TSEnumMember" || p?.type === "TSPropertySignature") return false;
        if (p?.type === "SwitchCase" && p.test === node) return false;
        if (p?.type === "MemberExpression" && p.computed && p.property === node) return false;
        if (isLiteralSchemaArg(node)) return false;
        return !inDetailedCopy(node);
      };
      return {
        /** @param {any} node */
        Literal(node) {
          if (typeof node.value === "string" && isCopyValue(node)) checkString(node);
        },
        /** @param {any} node */
        TemplateLiteral(node) {
          if (node.parent?.type !== "TaggedTemplateExpression" && isCopyValue(node)) checkString(node);
        },
      };
    }

    return {
      /** @param {any} node */
      JSXText(node) {
        if (!insideDetailed(node)) checkText(node, node.value);
      },
      /** @param {any} node `{"…"}`, `{cond && "…"}`, `{`…`}` as a child. */
      JSXExpressionContainer(node) {
        const parent = node.parent?.type;
        if (parent !== "JSXElement" && parent !== "JSXFragment") return;
        if (!insideDetailed(node)) for (const s of strings(node.expression)) checkString(s);
      },
      /** @param {any} node */
      JSXAttribute(node) {
        const name = node.name.type === "JSXNamespacedName" ? "" : String(node.name.name);
        if (!VISIBLE.has(name) || insideDetailed(node)) return;
        for (const s of strings(node.value)) checkString(s);
      },
      /** @param {any} node `{ label: "…" }` anywhere in a component file. */
      Property(node) {
        if (!TEXT_KEYS.has(propKey(node)) || node.computed) return;
        if (inDetailedCopy(node) || insideDetailed(node)) return;
        for (const s of strings(node.value)) checkString(s);
      },
    };
  },
};

export default rule;

