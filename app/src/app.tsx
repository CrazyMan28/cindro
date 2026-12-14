/**
 * The root (PLAN F09): services (the link and the stores), the layer stack, one MotionConfig and
 * the router behind the wake gate (S01). main.tsx passes the link from linkFactory and the browser history; tests pass a
 * FakeLink and a memory history.
 */
import {
  createBrowserHistory,
  RouterProvider,
  type RouterHistory,
} from "@tanstack/react-router";
import { useState } from "react";
import { browserConnect, type ConnectNative } from "./native/connect";
import type { CoreLink } from "./protocol/link/CoreLink";
import { createAppRouter } from "./routes/router";
import { AppProvider } from "./services/AppProvider";
import { ConnectNativeContext } from "./services/connect";
import { LayerProvider } from "./shell/layers";
import { MotionRoot } from "./shell/MotionRoot";
import { WakeGate } from "./shell/WakeGate";

export interface AppProps {
  link: CoreLink | null;
  history?: RouterHistory;
  /** Open on the wake (S01). main.tsx turns it on; tests and deep links leave it off. */
  wake?: boolean;
  /** Connect's platform calls (S01). main.tsx passes Tauri's; the default is the browser's. */
  connectNative?: ConnectNative;
}

export function App({ link, history, wake = false, connectNative }: AppProps) {
  const [native] = useState(() => connectNative ?? browserConnect());
  const [router] = useState(() =>
    createAppRouter(history ?? createBrowserHistory()),
  );
  return (
    <AppProvider link={link}>
      <ConnectNativeContext value={native}>
        <LayerProvider>
          <MotionRoot>
            <WakeGate enabled={wake} onNeedsConnect={() => { void router.navigate({ to: "/connect", replace: true }); }}>
              <RouterProvider router={router} />
            </WakeGate>
          </MotionRoot>
        </LayerProvider>
      </ConnectNativeContext>
    </AppProvider>
  );
}
