// @ts-check
/**
 * cindro/no-link-in-components: components never talk to Core or the network directly;
 * they read stores and call services/ hooks (ARCHITECTURE 5.1 and §6, PLAN F08/F10). Only
 * src/protocol, src/services, src/store, src/query and src/native hold a link.
 */
import { isTest, lastName, norm } from "./util.js";

const ALLOWED_DIRS = /\/src\/(services|native|protocol|store|query)\//;
const COMPONENT_DIRS = /\/src\/(ui|shell|routes|screens|components)\//;
const LINK_IMPORT = /(^|\/)protocol\/link(\/|$)|^@tauri-apps\/api\/core$/;
const LINKISH = /^(core|corelink)$|link$/i;
const LINK_METHODS = new Set(["call", "callRaw", "send", "connect"]);
const NETWORK_CTORS = new Set(["WebSocket", "EventSource", "XMLHttpRequest"]);

/** @param {string} file */
const isComponent = (file) =>
  !isTest(file) && !/\.stories\.tsx?$/.test(file) && !ALLOWED_DIRS.test(file) && (file.endsWith(".tsx") || COMPONENT_DIRS.test(file));

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "No links, invoke, fetch or sockets in components." },
    messages: {
      link: "Components don't import the link or Tauri invoke: use a services/ hook.",
      network: "Components don't call Core or the network: use a services/ hook.",
    },
    schema: [],
  },
  create(context) {
    const file = norm(context.filename);
    if (!isComponent(file)) return {};
    /** @param {any} node */
    const typeOnly = (node) =>
      node.importKind === "type" ||
      node.exportKind === "type" ||
      (node.specifiers?.length > 0 && node.specifiers.every((/** @type {any} */ s) => s.importKind === "type" || s.exportKind === "type"));
    /** @param {any} node @param {unknown} source */
    const checkSource = (node, source) => {
      if (typeof source === "string" && LINK_IMPORT.test(source)) context.report({ node, messageId: "link" });
    };
    return {
      /** @param {any} node */
      ImportDeclaration(node) {
        if (!typeOnly(node)) checkSource(node, node.source.value);
      },
      /** @param {any} node */
      ImportExpression(node) {
        if (node.source.type === "Literal") checkSource(node, node.source.value);
      },
      /** @param {any} node */
      ExportNamedDeclaration(node) {
        if (node.source && !typeOnly(node)) checkSource(node, node.source.value);
      },
      /** @param {any} node */
      ExportAllDeclaration(node) {
        if (!typeOnly(node)) checkSource(node, node.source.value);
      },
      /** @param {any} node */
      CallExpression(node) {
        const c = node.callee;
        if (c.type === "Identifier" && c.name === "fetch") context.report({ node, messageId: "network" });
        else if (c.type === "MemberExpression") {
          const method = lastName(c);
          if (method === "fetch" && /^(window|globalThis|self)$/.test(lastName(c.object))) context.report({ node, messageId: "network" });
          else if (LINK_METHODS.has(method) && LINKISH.test(lastName(c.object))) context.report({ node, messageId: "network" });
        }
      },
      /** @param {any} node */
      NewExpression(node) {
        if (NETWORK_CTORS.has(lastName(node.callee))) context.report({ node, messageId: "network" });
      },
    };
  },
};

export default rule;
