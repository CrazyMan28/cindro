import rule from "../../../../tools/lint-rules/no-link-in-components.js";
import { SRC, tester } from "./tester";

const component = `${SRC}/screens/home/Home.tsx`;

tester.run("cindro/no-link-in-components", rule, {
  valid: [
    { code: 'import { useHome } from "../../services/home";', filename: component },
    { code: 'import type { CoreLink } from "../../protocol/link/CoreLink";', filename: component },
    { code: 'import { WsLink } from "../protocol/link/WsLink";', filename: `${SRC}/services/link.ts` },
    { code: 'import { invoke } from "@tauri-apps/api/core";', filename: `${SRC}/native/index.ts` },
    { code: "fetch(url)", filename: `${SRC}/services/files.ts` },
    // Tests may use links.
    { code: 'import { FakeLink } from "../../protocol/link/FakeLink";', filename: `${SRC}/screens/home/Home.test.tsx` },
  ],
  invalid: [
    { code: 'import { WsLink } from "../../protocol/link/WsLink";', filename: component, errors: [{ messageId: "link" }] },
    { code: 'import { invoke } from "@tauri-apps/api/core";', filename: component, errors: [{ messageId: "link" }] },
    { code: "fetch('/api')", filename: component, errors: [{ messageId: "network" }] },
    { code: "new WebSocket(url)", filename: component, errors: [{ messageId: "network" }] },
    { code: 'link.call("bots.list", {})', filename: component, errors: [{ messageId: "network" }] },
    { code: 'core.callRaw("ping")', filename: `${SRC}/ui/Thing.tsx`, errors: [{ messageId: "network" }] },
  ],
});
