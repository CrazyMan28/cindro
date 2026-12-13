// @ts-check
/** Shared helpers for eslint-plugin-cindro. */

import { relative } from "node:path";

/** @param {string} filename */
export const norm = (filename) => filename.replace(/\\/g, "/");

const isAbsolute = (/** @type {string} */ p) => p.startsWith("/") || /^[A-Za-z]:\//.test(p);
/** Top-level folders of the app. */
const APP_ROOTS = /^(src|tests|tools|design|public|docs|src-tauri)\//;

/**
 * The linted file's path from the app root, with forward slashes: `src/ui/Button.tsx`,
 * `tests/fake/server.ts`. It is `path.relative(cwd, filename)` when ESLint runs in app/; when
 * the cwd is elsewhere (above the app, a RuleTester, another checkout, a Windows path) it falls
 * back to the part from the last `src/`. Rules match on this, never on the absolute path, so
 * folders above the app (`/home/ci/tests/…`, `/x/detailed/…`) and separators change nothing.
 * @param {{ filename: string; cwd?: string }} context
 */
export function appPath(context) {
  const file = norm(context.filename);
  let rel = file;
  if (isAbsolute(file) && context.cwd) {
    const r = norm(relative(context.cwd, context.filename));
    // A Windows path read on POSIX comes back as "…/C:/…": not inside the cwd.
    if (r && !r.startsWith("../") && !isAbsolute(r) && !/(^|\/)[A-Za-z]:\//.test(r)) rel = r;
  }
  rel = rel.replace(/^\.\//, "");
  // Above the app, the last `src/` is the app's (folders above it may look like app roots).
  const i = rel.lastIndexOf("/src/");
  if (i >= 0) return rel.slice(i + 1);
  return APP_ROOTS.test(rel) || !rel.includes("/") ? rel : rel.slice(rel.lastIndexOf("/") + 1);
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

/** Strip wrappers that do not change the value: `a?.b`, `x as T`, `x satisfies T`, `x!`. @param {any} e */
export function unwrap(e) {
  let n = e;
  while (n && (n.type === "ChainExpression" || n.type === "TSAsExpression" || n.type === "TSSatisfiesExpression" || n.type === "TSNonNullExpression")) n = n.expression;
  return n;
}

/**
 * Visit every node under `root` (depth first), with the parser's visitor keys.
 * @param {any} root @param {(node: any) => void} visit @param {Record<string, readonly string[]>} keys
 */
export function walk(root, visit, keys) {
  /** @type {any[]} */
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node.type !== "string") continue;
    visit(node);
    for (const k of keys[node.type] ?? []) {
      const v = node[k];
      if (Array.isArray(v)) for (let i = v.length - 1; i >= 0; i--) stack.push(v[i]);
      else if (v) stack.push(v);
    }
  }
}

/**
 * Simple aliases in a file: `const B = Button` → B ↦ Button (chains followed).
 * @param {import("eslint").SourceCode} sourceCode @returns {(name: string) => string}
 */
export function aliases(sourceCode) {
  /** @type {Map<string, string>} */
  const map = new Map();
  walk(
    sourceCode.ast,
    (n) => {
      if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.init?.type === "Identifier") map.set(n.id.name, n.init.name);
    },
    /** @type {any} */ (sourceCode.visitorKeys),
  );
  return (name) => {
    let n = name;
    for (let i = 0; i < 8 && map.has(n); i++) n = map.get(n) ?? n;
    return n;
  };
}

/**
 * The initialiser of the `const` an identifier names in this file, or undefined.
 * @param {import("eslint").Rule.RuleContext} context @param {any} id
 */
export function constInit(context, id) {
  if (id?.type !== "Identifier") return undefined;
  for (let scope = /** @type {any} */ (context.sourceCode.getScope(id)); scope; scope = scope.upper) {
    const v = scope.set.get(id.name);
    if (!v) continue;
    const def = v.defs[0];
    if (def?.type === "Variable" && def.parent?.kind === "const" && def.node.id.type === "Identifier") return def.node.init ?? undefined;
    return undefined;
  }
  return undefined;
}
