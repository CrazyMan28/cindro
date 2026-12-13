// @ts-check
/**
 * cindro/no-faint-on-raised: `faint` text sits only on bg, s1 or s2, the surfaces where it
 * passes contrast (DESIGN.md §4.1; src/design/tokens.test.ts checks the same three). Any other
 * fill (s3, s4, s4Hover, the dim fills…) fails. It restricts text colour only.
 *
 * The surface is the nearest enclosing style object that declares a background; a nested state
 * of the same style (`selectors`, `:hover`, `@media`) that raises the fill without setting its
 * own colour fails too. `recipe()` variants are read against `base`, both ways. Tokens are
 * read from `vars.color.x`, names destructured from `vars.color`, and `var(--x)` strings.
 */
import { appPath, isTest, lastName, propKey } from "./util.js";

/** The only surfaces faint text may sit on. */
const ALLOWED = new Set(["bg", "s1", "s2"]);
const BACKGROUND = new Set(["background", "backgroundColor"]);
const TEXT = new Set(["color", "WebkitTextFillColor", "caretColor", "textDecorationColor"]);
const CSS_VAR = /^\s*var\(--([a-z0-9-]+)\)\s*$/i;

const camel = (/** @type {string} */ s) => s.replace(/-([a-z0-9])/g, (_, c) => String(c).toUpperCase());

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "Faint text only on bg, s1 or s2." },
    messages: { raised: "`faint` text fails contrast here: it sits only on bg, s1 or s2. Use `mut` (DESIGN.md §4.1)." },
    schema: [],
  },
  create(context) {
    if (isTest(appPath(context))) return {};
    /** Local names destructured from `vars.color` (`const { s3, faint } = vars.color`). @type {Map<string, string>} */
    const fromColor = new Map();

    /** The colour token a value names, or "" when it is not a colour token. @param {any} v */
    const token = (v) => {
      if (!v) return "";
      if (v.type === "MemberExpression") {
        const obj = v.object;
        return obj.type === "MemberExpression" && lastName(obj) === "color" ? lastName(v) : "";
      }
      if (v.type === "Identifier") return fromColor.get(v.name) ?? "";
      if (v.type === "Literal" && typeof v.value === "string") {
        const m = CSS_VAR.exec(v.value);
        return m?.[1] ? camel(m[1]) : "";
      }
      return "";
    };

    /** The surface an object declares, "" for none or an unknown value. @param {any} obj */
    const surface = (obj) => {
      for (const p of obj.properties) if (p.type === "Property" && BACKGROUND.has(propKey(p))) return token(p.value);
      return "";
    };
    /** @param {any} obj */
    const setsText = (obj) => obj.properties.some((/** @type {any} */ p) => p.type === "Property" && TEXT.has(propKey(p)));
    const raised = (/** @type {string} */ s) => s !== "" && !ALLOWED.has(s);

    /** A nested state of `obj` (at any depth) that raises the fill and keeps the inherited text colour. @param {any} obj @returns {boolean} */
    const raisedState = (obj) =>
      obj.properties.some((/** @type {any} */ p) => {
        if (p.type !== "Property" || p.value.type !== "ObjectExpression") return false;
        const inner = p.value;
        if (setsText(inner)) return false;
        return raised(surface(inner)) || raisedState(inner);
      });

    /** `recipe({ base, variants })`: the base object for an object inside `variants`, or the reverse. @param {any} obj */
    const recipeOf = (obj) => {
      for (let p = obj.parent; p; p = p.parent) {
        if (p.type === "CallExpression") return p.arguments[0]?.type === "ObjectExpression" && lastName(p.callee) === "recipe" ? p.arguments[0] : undefined;
      }
      return undefined;
    };
    /** @param {any} rec @param {string} key */
    const recipePart = (rec, key) => rec.properties.find((/** @type {any} */ p) => p.type === "Property" && propKey(p) === key)?.value;

    /** @param {any} variants Every leaf style object in `variants: { group: { name: {...} } }`. @returns {any[]} */
    const variantStyles = (variants) =>
      variants?.type === "ObjectExpression"
        ? variants.properties.flatMap((/** @type {any} */ g) =>
            g.type === "Property" && g.value.type === "ObjectExpression"
              ? g.value.properties.filter((/** @type {any} */ v) => v.type === "Property" && v.value.type === "ObjectExpression").map((/** @type {any} */ v) => v.value)
              : [],
          )
        : [];

    /** @param {any} node A faint value under a text-colour key in `obj`. @param {any} obj */
    const check = (node, obj) => {
      // The nearest enclosing object with a declared surface decides.
      /** @type {any} */
      let o = obj;
      let found = "";
      for (let p = obj; p && p.type !== "CallExpression" && p.type !== "JSXAttribute"; p = p.parent) {
        if (p.type !== "ObjectExpression") continue;
        o = p;
        found = surface(p);
        if (found) break;
      }
      const rec = recipeOf(obj);
      if (!found && rec) {
        const base = recipePart(rec, "base");
        if (base?.type === "ObjectExpression" && base !== o) found = surface(base);
      }
      let bad = raised(found) || raisedState(obj);
      // A recipe base with faint text: any variant that raises the fill without its own colour.
      if (!bad && rec && recipePart(rec, "base") === obj) {
        bad = variantStyles(recipePart(rec, "variants")).some((v) => !setsText(v) && raised(surface(v)));
      }
      if (bad) context.report({ node, messageId: "raised" });
    };

    return {
      /** @param {any} node */
      VariableDeclarator(node) {
        if (node.id.type !== "ObjectPattern" || node.init?.type !== "MemberExpression" || lastName(node.init) !== "color") return;
        for (const p of node.id.properties) {
          if (p.type === "Property" && p.value.type === "Identifier") fromColor.set(p.value.name, propKey(p));
        }
      },
      /** @param {any} node */
      Property(node) {
        if (!TEXT.has(propKey(node)) || node.parent?.type !== "ObjectExpression") return;
        if (token(node.value) !== "faint") return;
        check(node.value, node.parent);
      },
    };
  },
};

export default rule;
