// @ts-check
/**
 * cindro/no-link-in-components: components never talk to Core or the network directly
 * (ARCHITECTURE 5.1, PLAN F08). They read stores and call services; only src/protocol,
 * src/services, src/store, src/query and src/native hold a link.
 */
const LINK_MODULE = /(^|\/)protocol\/link(\/|$)/;
const TAURI_CORE = "@tauri-apps/api/core";
const COMPONENT_DIR = /\/src\/(ui|shell|routes|screens|components)\//;
const LINK_METHODS = new Set(["call", "callRaw", "send", "connect"]);

/** @param {string} file */
const isComponent = (file) =>
  !/\.(test|spec|stories)\.tsx?$/.test(file) && (COMPONENT_DIR.test(file) || (/\/src\//.test(file) && file.endsWith(".tsx")));

/** @param {import("estree").Node} node */
const nameOf = (node) =>
  node.type === "Identifier" ? node.name : node.type === "MemberExpression" && node.property.type === "Identifier" ? node.property.name : undefined;

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "Components read stores and call services; they never hold a link or call the network." },
    messages: {
      link: "Components don't import the link or Tauri invoke: read a store or call a service (src/services).",
      network: "Components don't call the network: go through a service (src/services).",
      call: "Components don't call Core: go through a service (src/services).",
    },
    schema: [],
  },
  create(context) {
    const file = context.filename.replace(/\\/g, "/");
    if (!isComponent(file)) return {};
    /** @param {any} node */
    const typeOnly = (node) =>
      node.importKind === "type" ||
      (node.specifiers?.length > 0 && node.specifiers.every((/** @type {any} */ s) => s.importKind === "type"));
    /** @param {any} node @param {unknown} source */
    const checkSource = (node, source) => {
      if (typeof source !== "string") return;
      if (source === TAURI_CORE || LINK_MODULE.test(source)) context.report({ node, messageId: "link" });
    };
    return {
      ImportDeclaration(node) {
        if (!typeOnly(node)) checkSource(node, node.source.value);
      },
      ImportExpression(node) {
        if (node.source.type === "Literal") checkSource(node, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source && node.exportKind !== "type") checkSource(node, node.source.value);
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type === "Identifier" && callee.name === "fetch") context.report({ node, messageId: "network" });
        else if (callee.type === "MemberExpression" && callee.property.type === "Identifier") {
          const method = callee.property.name;
          if (method === "fetch" && nameOf(callee.object) === "window") context.report({ node, messageId: "network" });
          else if (LINK_METHODS.has(method) && /link$/i.test(nameOf(callee.object) ?? "")) context.report({ node, messageId: "call" });
        }
      },
      NewExpression(node) {
        const n = nameOf(node.callee);
        if (n === "WebSocket" || n === "EventSource" || n === "XMLHttpRequest") context.report({ node, messageId: "network" });
      },
    };
  },
};

export default rule;
