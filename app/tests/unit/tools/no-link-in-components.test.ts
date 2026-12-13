/** F08 DoD: no component calls the network directly (cindro/no-link-in-components). */
import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";
import rule from "../../../tools/lint-rules/no-link-in-components.js";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { parser: tseslint.parser, ecmaVersion: 2022, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } } });

tester.run("cindro/no-link-in-components", rule, {
  valid: [
    // Stores, services and the protocol layer may talk to Core.
    { code: 'import { WsLink } from "../protocol/link/WsLink";', filename: "/repo/app/src/services/useSend.ts" },
    { code: 'import { invoke } from "@tauri-apps/api/core";', filename: "/repo/app/src/native/ipc.ts" },
    { code: 'import { createAppStore } from "../store/ingest";', filename: "/repo/app/src/store/app.ts" },
    // A type-only import is fine in a component.
    { code: 'import type { CoreLink } from "../protocol/link/CoreLink";', filename: "/repo/app/src/ui/Thing.tsx" },
    // Ordinary component code.
    { code: "export const X = () => null;", filename: "/repo/app/src/ui/X.tsx" },
    // Tests may build links.
    { code: 'import { FakeLink } from "../protocol/link/FakeLink";', filename: "/repo/app/src/ui/X.test.tsx" },
  ],
  invalid: [
    { code: 'import { WsLink } from "../protocol/link/WsLink";', filename: "/repo/app/src/ui/Thing.tsx", errors: [{ messageId: "link" }] },
    { code: 'import { invoke } from "@tauri-apps/api/core";', filename: "/repo/app/src/shell/TitleBar.tsx", errors: [{ messageId: "link" }] },
    { code: 'import { FakeLink } from "../../protocol/link/FakeLink";', filename: "/repo/app/src/routes/chat.tsx", errors: [{ messageId: "link" }] },
    { code: "const r = fetch('/x');", filename: "/repo/app/src/ui/Thing.tsx", errors: [{ messageId: "network" }] },
    { code: "const w = new WebSocket('ws://x');", filename: "/repo/app/src/screens/Home.tsx", errors: [{ messageId: "network" }] },
    { code: "link.callRaw('ping', {});", filename: "/repo/app/src/ui/Thing.tsx", errors: [{ messageId: "network" }] },
    { code: "props.link.call('ping', {});", filename: "C:\\repo\\app\\src\\ui\\Thing.tsx", errors: [{ messageId: "network" }] },
    // Sending on or connecting a link is the network too (kept through the F09 merge).
    { code: "link.send({ op: 'x' });", filename: "/repo/app/src/ui/Thing.tsx", errors: [{ messageId: "network" }] },
    { code: "void props.coreLink.connect();", filename: "/repo/app/src/shell/Thing.tsx", errors: [{ messageId: "network" }] },
  ],
});
