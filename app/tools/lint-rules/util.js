// @ts-check
/** Shared helpers for eslint-plugin-cindro. */

import { relative } from "node:path";

/** @param {string} filename */
export const norm = (filename) => filename.replace(/\\/g, "/");

const isAbsolute = (/** @type {string} */ p) => p.startsWith("/") || /^[A-Za-z]:\//.test(p);

/**
 * The linted file's path from the app root, with forward slashes: `src/ui/Button.tsx`,
 * `tests/fake/server.ts`. It is `path.relative(cwd, filename)`; a file outside the cwd (a
 * RuleTester path, another checkout) falls back to the part from its last `src/`. Rules match
 * on this, never on the absolute path, so folders above the app (`/home/ci/tests/…`,
 * `/x/detailed/…`) and Windows separators change nothing.
 * @param {{ filename: string; cwd?: string }} context
 */
export function appPath(context) {
  const file = norm(context.filename);
  if (!isAbsolute(file)) return file.replace(/^\.\//, "");
  const rel = context.cwd ? norm(relative(context.cwd, context.filename)) : "";
  if (rel && !rel.startsWith("../") && !isAbsolute(rel)) return rel;
  const i = file.lastIndexOf("/src/");
  return i >= 0 ? file.slice(i + 1) : file.slice(file.lastIndexOf("/") + 1);
}

/** Test files (`*.test.ts(x)`, `*.spec.ts(x)`): every cindro rule skips them. @param {string} rel */
export const isTest = (rel) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel);

/**
 * Detailed-only files may show internal words and raw ids: `*Detailed.tsx`, `*DetailedOnly.tsx`
 * and anything in a `detailed/` folder, under src/ (DESIGN.md §9).
 * @param {string} rel the app path from appPath()
 */
export const isDetailedFile = (rel) => /^src\/(?:.+\/)?detailed\//.test(rel) || /^src\/(?:.+\/)?[^/]*Detailed(?:Only)?\.tsx$/.test(rel);

/** The last name of a JSX element (`ui.EmptyState` → `EmptyState`). @param {any} name */
export function jsxName(name) {
  if (!name) return "";
  if (name.type === "JSXIdentifier") return name.name;
  if (name.type === "JSXMemberExpression") return name.property.name;
  if (name.type === "JSXNamespacedName") return name.name.name;
  return "";
}

/** Whether a node sits inside `<Detailed>` (rendered only in Detailed mode). @param {any} node */
export function insideDetailed(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === "JSXElement" && /^Detailed(Only)?$/.test(jsxName(p.openingElement.name))) return true;
  }
  return false;
}

/** The final name of an Identifier or a.b.c member chain. @param {any} node */
export function lastName(node) {
  if (!node) return "";
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") return node.property.name;
  return "";
}

/** A JSX attribute's static string value, if it has one. @param {any} attr */
export function attrString(attr) {
  const v = attr?.value;
  if (!v) return undefined;
  if (v.type === "Literal" && typeof v.value === "string") return v.value;
  if (v.type === "JSXExpressionContainer" && v.expression.type === "Literal" && typeof v.expression.value === "string") return v.expression.value;
  return undefined;
}

/** A numeric literal (also `-n`), or undefined. @param {any} node */
export function numberOf(node) {
  if (node?.type === "Literal" && typeof node.value === "number") return node.value;
  if (node?.type === "UnaryExpression" && node.operator === "-" && node.argument.type === "Literal" && typeof node.argument.value === "number") return -node.argument.value;
  return undefined;
}

/** The static key of a Property. @param {any} prop */
export function propKey(prop) {
  if (prop?.type !== "Property") return "";
  if (prop.key.type === "Identifier" && !prop.computed) return prop.key.name;
  if (prop.key.type === "Literal") return String(prop.key.value);
  return "";
}
