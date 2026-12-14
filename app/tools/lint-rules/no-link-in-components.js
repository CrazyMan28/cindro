// @ts-check
/**
 * cindro/no-link-in-components: components never talk to Core or the network directly;
 * effects live in services/ hooks (ARCHITECTURE §6, F08).
 */
import { isTest, lastName, norm } from "./util.js";

const ALLOWED_DIRS = /\/src\/(services|native|protocol|store|query)\//;
const LINK_IMPORT = /(^|\/)protocol\/link\/|^@tauri-apps\/api\/core$/;
const LINKISH = /^(link|core|corelink)$/i;

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "No links, invoke, fetch or sockets in components." },
    messages: {
      link: "Components don't import the link or Tauri invoke: use a services/ hook.",
      network: "Components don't call the network: use a services/ hook.",
    },
    schema: [],
  },
  create(context) {
    const file = norm(context.filename);
    if (!file.endsWith(".tsx") || isTest(file) || ALLOWED_DIRS.test(file)) return {};
    return {
      /** @param {any} node */
      ImportDeclaration(node) {
        if (node.importKind === "type") return;
        if (node.specifiers.length > 0 && node.specifiers.every((/** @type {any} */ s) => s.importKind === "type")) return;
        if (LINK_IMPORT.test(String(node.source.value))) context.report({ node, messageId: "link" });
      },
      /** @param {any} node */
      CallExpression(node) {
        const c = node.callee;
        if (c.type === "Identifier" && c.name === "fetch") context.report({ node, messageId: "network" });
        else if (c.type === "MemberExpression" && (lastName(c) === "call" || lastName(c) === "callRaw") && LINKISH.test(lastName(c.object)))
          context.report({ node, messageId: "network" });
      },
      /** @param {any} node */
      NewExpression(node) {
        const n = lastName(node.callee);
        if (n === "WebSocket" || n === "EventSource") context.report({ node, messageId: "network" });
      },
    };
  },
};

export default rule;
