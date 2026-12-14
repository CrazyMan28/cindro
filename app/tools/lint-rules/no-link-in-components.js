// @ts-check
/**
 * cindro/no-link-in-components: only services/ (with native/, protocol/ and query/ below it)
 * talks to Core, Tauri IPC or the network. Components, their hooks and store slices never do:
 * slices are pure reducers and effects live in services/ hooks (ARCHITECTURE §5.1, §6, F08).
 *
 * Runs on every non-test .ts/.tsx under src/ outside those folders.
 */
import { appPath, isTest, lastName, unwrap } from "./util.js";

const ALLOWED_DIRS = /^src\/(services|native|protocol|query)\//;
const LINK_SOURCE = /(^|\/)protocol\/link(\/|$)|^@tauri-apps\/(api\/core|api\/event|plugin-http|plugin-websocket)(\/|$)/;
/** Receivers that are a link: `link`, `core`, `wsLink`, `coreLink`, `tauriLink`… */
const LINKISH = /^(core|corelink|[a-z]*link)$/i;
/** What a link does on the wire (F08's rule): calling, sending and connecting it. */
const LINK_METHODS = new Set(["call", "callRaw", "send", "connect"]);
const NETWORK_CTORS = new Set(["WebSocket", "EventSource", "XMLHttpRequest"]);
const GLOBALS = new Set(["window", "globalThis", "self"]);

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: { description: "No links, Tauri IPC, fetch or sockets outside services/." },
    messages: {
      link: "Components, hooks and slices don't import the link or Tauri IPC: use a services/ hook.",
      network: "Components, hooks and slices don't call the network: use a services/ hook.",
    },
    schema: [],
  },
  create(context) {
    const file = appPath(context);
    if (!/^src\/.*\.tsx?$/.test(file) || /\.d\.ts$/.test(file) || isTest(file) || ALLOWED_DIRS.test(file)) return {};

    /** @param {any} node @param {any} source */
    const checkSource = (node, source) => {
      if (source?.type === "Literal" && typeof source.value === "string" && LINK_SOURCE.test(source.value)) context.report({ node, messageId: "link" });
    };

    /** A link receiver: `link`, `x.coreLink`, `useLink()`. @param {any} obj */
    const isLink = (obj) => {
      const o = unwrap(obj);
      if (o?.type === "CallExpression") return /^use\w*Link$/.test(lastName(o.callee));
      return LINKISH.test(lastName(o));
    };

    return {
      /** @param {any} node */
      ImportDeclaration(node) {
        if (node.importKind === "type") return;
        if (node.specifiers.length > 0 && node.specifiers.every((/** @type {any} */ s) => s.importKind === "type")) return;
        checkSource(node, node.source);
      },
      /** @param {any} node */
      ExportNamedDeclaration(node) {
        if (node.exportKind !== "type") checkSource(node, node.source);
      },
      /** @param {any} node */
      ExportAllDeclaration(node) {
        if (node.exportKind !== "type") checkSource(node, node.source);
      },
      /** @param {any} node */
      ImportExpression(node) {
        checkSource(node, node.source);
      },
      /** @param {any} node */
      CallExpression(node) {
        const c = unwrap(node.callee);
        if (c.type === "Identifier" && c.name === "fetch") context.report({ node, messageId: "network" });
        else if (c.type === "MemberExpression" && lastName(c) === "fetch" && GLOBALS.has(lastName(c.object))) context.report({ node, messageId: "network" });
        else if (c.type === "MemberExpression" && LINK_METHODS.has(lastName(c)) && isLink(c.object))
          context.report({ node, messageId: "network" });
      },
      /** @param {any} node */
      NewExpression(node) {
        if (NETWORK_CTORS.has(lastName(node.callee))) context.report({ node, messageId: "network" });
      },
    };
  },
};

export default rule;
