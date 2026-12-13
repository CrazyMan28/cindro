import rule from "../../../../tools/lint-rules/no-link-in-components.js";
import { SRC, tester } from "./tester";

const component = `${SRC}/screens/home/Home.tsx`;
const hook = `${SRC}/screens/home/useHome.ts`;
const link = { messageId: "link" };
const network = { messageId: "network" };

tester.run("cindro/no-link-in-components", rule, {
  valid: [
    { code: 'import { useHome } from "../../services/home";', filename: component },
    { code: 'import type { CoreLink } from "../../protocol/link/CoreLink";', filename: component },
    { code: 'import type { UnlistenFn } from "@tauri-apps/api/event";', filename: hook },
    { code: 'import { WsLink } from "../protocol/link/WsLink";', filename: `${SRC}/services/link.ts` },
    { code: 'import { invoke } from "@tauri-apps/api/core";', filename: `${SRC}/native/index.ts` },
    { code: 'import { listen } from "@tauri-apps/api/event";', filename: `${SRC}/native/events.ts` },
    { code: "fetch(url)", filename: `${SRC}/services/files.ts` },
    { code: "fetch(url)", filename: `${SRC}/query/client.ts` },
    { code: "items.call(x)", filename: hook },
    // Tests may use links.
    { code: 'import { FakeLink } from "../../protocol/link/FakeLink";', filename: `${SRC}/screens/home/Home.test.tsx` },
    { code: 'fetch("/x")', filename: `${SRC}/screens/home/useHome.test.ts` },
  ],
  invalid: [
    { code: 'import { WsLink } from "../../protocol/link/WsLink";', filename: component, errors: [link] },
    { code: 'import { invoke } from "@tauri-apps/api/core";', filename: component, errors: [link] },
    { code: "fetch('/api')", filename: component, errors: [network] },
    { code: "new WebSocket(url)", filename: component, errors: [network] },
    { code: 'link.call("bots.list", {})', filename: component, errors: [network] },
    { code: 'core.callRaw("ping")', filename: `${SRC}/ui/Thing.tsx`, errors: [network] },
    // .ts hooks next to components, and store slices (they never call the network).
    { code: 'fetch("/x")', filename: hook, errors: [network] },
    { code: 'fetch("/x")', filename: `${SRC}/store/bots.ts`, errors: [network] },
    { code: 'fetch("/x")', filename: `${SRC}/store/Provider.tsx`, errors: [network] },
    { code: 'fetch("/x")', filename: `${SRC}/cards/ApprovalCard.tsx`, errors: [network] },
    // Other ways to reach the network.
    { code: 'window.fetch("/x")', filename: component, errors: [network] },
    { code: 'globalThis.fetch("/x")', filename: component, errors: [network] },
    { code: "new XMLHttpRequest()", filename: component, errors: [network] },
    { code: 'useLink().call("bots.list", {})', filename: hook, errors: [network] },
    { code: 'wsLink.call("bots.list", {})', filename: hook, errors: [network] },
    { code: 'coreLink.callRaw("ping")', filename: hook, errors: [network] },
    // Every way to pull in the link or Tauri IPC.
    { code: 'import { WsLink } from "../../protocol/link";', filename: component, errors: [link] },
    { code: 'import { X } from "@/protocol/link";', filename: component, errors: [link] },
    { code: 'import { listen } from "@tauri-apps/api/event";', filename: hook, errors: [link] },
    { code: 'import { fetch as f } from "@tauri-apps/plugin-http";', filename: component, errors: [link] },
    { code: 'import WebSocket from "@tauri-apps/plugin-websocket";', filename: component, errors: [link] },
    { code: 'export { WsLink } from "../../protocol/link/WsLink";', filename: component, errors: [link] },
    { code: 'export * from "../../protocol/link";', filename: hook, errors: [link] },
    { code: 'const m = () => import("../../protocol/link/WsLink");', filename: component, errors: [link] },
    // Paths are read from src/: Windows separators, and a services/ folder above the app.
    { code: 'fetch("/x")', filename: "C:\\repo\\app\\src\\screens\\home\\useHome.ts", errors: [network] },
    { code: 'fetch("/x")', filename: "/opt/src/services/cindro/app/src/screens/Home.tsx", errors: [network] },
  ],
});
