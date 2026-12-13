// @ts-check
/**
 * cindro/glossary-copy: user-facing strings use plain words (DESIGN.md §9). Checks string
 * values in src/copy/ and visible JSX text and attributes, outside Detailed-only places.
 * BANNED must equal the words in src/copy/glossary.ts (a test checks it).
 */
import { attrString, insideDetailed, isDetailedFile, isTest, norm, propKey } from "./util.js";

/** @type {Record<string, string>} internal word → shown word */
const TABLE = {
  session: "chat", sessions: "chat",
  job: "task", jobs: "task", worker: "task", workers: "task",
  "task queue": "Queue",
  daemon: "Cindro Core", jarvisd: "Cindro Core",
  "mcp server": "Tool connection", mcp: "Tool connection",
  plugin: "Add-on", plugins: "Add-on",
  connector: "Account", connectors: "Account",
  approval: "Needs your OK", approvals: "Needs your OK",
  policy: "Permissions", policies: "Permissions",
  judge: "Safety reviewer",
  constitution: "House rules",
  grant: "Standing OK", grants: "Standing OK",
  "kill switch": "Off switch",
  snapshot: "Restore point", snapshots: "Restore point",
  "audit log": "Activity record",
  lend: "What bots may use here", lending: "What bots may use here",
  provider: "Sharing", providers: "Sharing",
  outpost: "Remote machine", outposts: "Remote machine",
  widget: "Live card", widgets: "Live card",
  "emergency.stop": "STOP", "emergency stop": "STOP",
  profile: "Brain",
  schedule: "Routine", schedules: "Routine", "check-in": "Routine", "check-ins": "Routine",
};

export const BANNED = Object.keys(TABLE);

const escape = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Longest first so "mcp server" wins over "mcp"; whole words only.
const TERMS = new RegExp(
  `(?<![A-Za-z0-9_])(${[...BANNED].sort((a, b) => b.length - a.length).map(escape).join("|")})(?![A-Za-z0-9_])`,
  "i",
);

/** Visible JSX attributes. */
const VISIBLE = new Set(["title", "label", "aria-label", "placeholder", "alt", "footnote", "tooltip", "description"]);

/** @param {any} node Inside `detailed: {...}` or `const detailed = ...`. */
function inDetailedCopy(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === "Property" && propKey(p) === "detailed") return true;
    if (p.type === "VariableDeclarator" && p.id.type === "Identifier" && p.id.name === "detailed") return true;
  }
  return false;
}

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "Plain words in user-facing copy (DESIGN.md §9)." },
    messages: { banned: 'Say "{{shown}}", not "{{term}}" (DESIGN.md §9 plain words).' },
    schema: [],
  },
  create(context) {
    const file = norm(context.filename);
    if (isTest(file) || isDetailedFile(file)) return {};
    const copyFile = /\/src\/copy\//.test(file) && !/\/src\/copy\/glossary\.ts$/.test(file);
    const jsxFile = /\/src\/.*\.tsx$/.test(file);
    if (!copyFile && !jsxFile) return {};

    /** @param {any} node @param {string} text */
    const check = (node, text) => {
      const m = TERMS.exec(text);
      if (!m?.[1]) return;
      const term = m[1].toLowerCase();
      context.report({ node, messageId: "banned", data: { term, shown: TABLE[term] ?? "" } });
    };

    /** @param {any} node A string in copy that is a value (not a key or an import). */
    const isCopyValue = (node) => {
      const p = node.parent;
      if (p?.type === "Property" && p.key === node) return false;
      if (p?.type === "ImportDeclaration" || p?.type === "ExportAllDeclaration" || p?.type === "ExportNamedDeclaration") return false;
      if (p?.type === "TSLiteralType") return false;
      return !inDetailedCopy(node);
    };

    if (copyFile) {
      return {
        /** @param {any} node */
        Literal(node) {
          if (typeof node.value === "string" && isCopyValue(node)) check(node, node.value);
        },
        /** @param {any} node */
        TemplateLiteral(node) {
          if (!isCopyValue(node)) return;
          for (const q of node.quasis) check(node, q.value.cooked ?? q.value.raw);
        },
      };
    }
    return {
      /** @param {any} node */
      JSXText(node) {
        if (!insideDetailed(node)) check(node, node.value);
      },
      /** @param {any} node */
      JSXAttribute(node) {
        if (!VISIBLE.has(String(node.name.name))) return;
        const s = attrString(node);
        if (s !== undefined && !insideDetailed(node)) check(node, s);
      },
    };
  },
};

export default rule;
