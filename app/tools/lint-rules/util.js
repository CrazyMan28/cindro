// @ts-check
/** Shared helpers for eslint-plugin-cindro. */

/** @param {string} filename */
export const norm = (filename) => filename.replace(/\\/g, "/");

/** @param {string} file */
export const isTest = (file) => /\.(test|spec)\.[jt]sx?$/.test(file) || /\/tests?\//.test(file);

/** @param {string} file Detailed-only places may show internal words and raw ids. */
export const isDetailedFile = (file) => /\/detailed\//.test(file) || /Detailed[^/]*\.tsx?$/.test(file);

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
