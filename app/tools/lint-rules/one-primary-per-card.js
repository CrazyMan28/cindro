// @ts-check
/**
 * cindro/one-primary-per-card: a card has at most one primary action (DESIGN.md §0 rule 3, §5).
 *
 * Primaries: `<Button variant="primary">`, `<CommitButton>` unless its variant is not primary
 * (it defaults to primary), `<HoldButton>`, and `<EmptyState>`/`<ErrorState>` (each renders one
 * primary). Counted through children, `&&`/`||`, ternaries (the larger branch: only one
 * renders), JSX-valued props and simple aliases (`const B = Button`). A primary inside `.map()`
 * repeats per item, so it is reported on its own. A card is a `<Card>`/`<…Card>` element, or,
 * in a `*Card.tsx` file, what a component defined there returns.
 */
import { aliases, appPath, attrString, isTest, jsxName } from "./util.js";

const isCardName = (/** @type {string} */ name) => /^(Card|[A-Z]\w*Card)$/.test(name);
const ALWAYS_PRIMARY = new Set(["HoldButton", "EmptyState", "ErrorState"]);
const MANY = 2;
const REPEATED = Number.POSITIVE_INFINITY;

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "One primary action per card." },
    messages: {
      many: "<{{name}}> has {{n}} primary actions: keep one, make the rest secondary or quiet.",
      repeated: "<{{name}}> repeats a primary action per item (.map): one primary per card, make these secondary.",
    },
    schema: [],
  },
  create(context) {
    const file = appPath(context);
    if (isTest(file)) return {};
    const cardFile = /(^|\/)[^/]*Card\.tsx$/.test(file);
    /** @type {(name: string) => string} */
    let real = (n) => n;

    /** @param {any} el A JSXElement. */
    const nameOf = (el) => real(jsxName(el.openingElement.name));

    /** @param {any} el @returns {boolean} */
    const isPrimary = (el) => {
      const name = nameOf(el);
      if (ALWAYS_PRIMARY.has(name)) return true;
      if (name !== "Button" && name !== "CommitButton") return false;
      const variant = el.openingElement.attributes.find((/** @type {any} */ a) => a.type === "JSXAttribute" && a.name.name === "variant");
      if (!variant) return name === "CommitButton";
      return attrString(variant) === "primary";
    };

    /** Primaries a JSX element renders, its own props included; nested cards count on their own. @param {any} el @returns {number} */
    function inElement(el) {
      let n = isPrimary(el) ? 1 : 0;
      for (const a of el.openingElement.attributes) {
        if (a.type === "JSXAttribute" && a.value?.type === "JSXExpressionContainer") n += inExpr(a.value.expression);
        else if (a.type === "JSXAttribute" && a.value?.type === "JSXElement") n += inNode(a.value);
      }
      for (const c of el.children ?? []) n += inNode(c);
      return n;
    }

    /** @param {any} node A JSX child or element. @returns {number} */
    function inNode(node) {
      if (!node) return 0;
      if (node.type === "JSXElement") return isCardName(nameOf(node)) ? 0 : inElement(node);
      if (node.type === "JSXFragment") return node.children.reduce((/** @type {number} */ s, /** @type {any} */ c) => s + inNode(c), 0);
      if (node.type === "JSXExpressionContainer") return inExpr(node.expression);
      return 0;
    }

    /** @param {any} e An expression inside JSX. @returns {number} */
    function inExpr(e) {
      if (!e) return 0;
      switch (e.type) {
        case "JSXElement":
        case "JSXFragment":
          return inNode(e);
        case "LogicalExpression":
          return inExpr(e.left) + inExpr(e.right);
        case "ConditionalExpression":
          return Math.max(inExpr(e.consequent), inExpr(e.alternate));
        case "ArrayExpression":
          return e.elements.reduce((/** @type {number} */ s, /** @type {any} */ x) => s + inExpr(x), 0);
        case "TSAsExpression":
        case "TSSatisfiesExpression":
        case "TSNonNullExpression":
        case "ChainExpression":
          return inExpr(e.expression);
        case "CallExpression": {
          const c = e.callee;
          const method = c.type === "MemberExpression" && !c.computed ? c.property.name : "";
          if (method !== "map" && method !== "flatMap") return 0;
          const fn = e.arguments[0];
          if (fn?.type !== "ArrowFunctionExpression" && fn?.type !== "FunctionExpression") return 0;
          return returned(fn).some((r) => inExpr(r) > 0) ? REPEATED : 0;
        }
        default:
          return 0;
      }
    }

    /** What a function returns: its expression body, or its own return statements. @param {any} fn @returns {any[]} */
    function returned(fn) {
      if (fn.body.type !== "BlockStatement") return [fn.body];
      /** @type {any[]} */
      const out = [];
      /** @param {any} node */
      const scan = (node) => {
        if (!node || typeof node.type !== "string") return;
        if (node.type === "ReturnStatement") {
          if (node.argument) out.push(node.argument);
          return;
        }
        if (/Function/.test(node.type) || node.type === "ClassDeclaration" || node.type === "ClassExpression") return;
        for (const k of context.sourceCode.visitorKeys[node.type] ?? []) {
          const v = node[k];
          if (Array.isArray(v)) v.forEach(scan);
          else scan(v);
        }
      };
      fn.body.body.forEach(scan);
      return out;
    }

    /** @param {any} node @param {string} name @param {number} n */
    const report = (node, name, n) => {
      if (n === REPEATED) context.report({ node, messageId: "repeated", data: { name } });
      else if (n >= MANY) context.report({ node, messageId: "many", data: { name, n: String(n) } });
    };

    /** A component's name: `function X`, `const X = () =>`, `const X = memo(function …)`. @param {any} fn */
    const componentName = (fn) => {
      if (fn.id?.name) return fn.id.name;
      let p = fn.parent;
      if (p?.type === "CallExpression") p = p.parent;
      return p?.type === "VariableDeclarator" && p.id.type === "Identifier" ? p.id.name : "";
    };

    /** In *Card.tsx, a PascalCase component's returned JSX is the card. @param {any} fn */
    const checkComponent = (fn) => {
      const name = componentName(fn);
      if (!/^[A-Z]/.test(name)) return;
      let worst = 0;
      for (const r of returned(fn)) {
        // A <Card> root is checked as an element.
        if (r.type === "JSXElement" && isCardName(nameOf(r))) continue;
        worst = Math.max(worst, inExpr(r));
      }
      report(fn.id ?? fn, name, worst);
    };

    return {
      Program() {
        real = aliases(context.sourceCode);
      },
      /** @param {any} node */
      JSXElement(node) {
        const name = nameOf(node);
        if (!isCardName(name)) return;
        let n = 0;
        for (const c of node.children ?? []) n += inNode(c);
        for (const a of node.openingElement.attributes) {
          if (a.type === "JSXAttribute" && a.value?.type === "JSXExpressionContainer") n += inExpr(a.value.expression);
        }
        report(node.openingElement, name, n);
      },
      ...(cardFile
        ? {
            /** @param {any} node */
            FunctionDeclaration: checkComponent,
            /** @param {any} node */
            FunctionExpression: checkComponent,
            /** @param {any} node */
            ArrowFunctionExpression(node) {
              // Arrows passed to .map() are not components.
              if (node.parent?.type === "VariableDeclarator" || (node.parent?.type === "CallExpression" && node.parent.parent?.type === "VariableDeclarator")) checkComponent(node);
            },
          }
        : {}),
    };
  },
};

export default rule;
