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
import { browserSharing, type SharingNative } from "./native/sharing";
import type { CoreLink } from "./protocol/link/CoreLink";
import { createAppRouter } from "./routes/router";
import { AppProvider } from "./services/AppProvider";
import { ConnectNativeContext } from "./services/connect";
import { SharingProvider } from "./services/devices";
import { LayerProvider } from "./shell/layers";
import { MotionRoot } from "./shell/MotionRoot";
import { PrefsSync } from "./shell/PrefsSync";
import { CanvasPortalProvider } from "./ui/CanvasPortal";
import { WakeGate } from "./shell/WakeGate";

export interface AppProps {
  link: CoreLink | null;
  history?: RouterHistory;
  /** Open on the wake (S01). main.tsx turns it on; tests and deep links leave it off. */
  wake?: boolean;
  /** Connect's platform calls (S01). main.tsx passes Tauri's; the default is the browser's. */
  connectNative?: ConnectNative;
  /** Sharing on a Windows computer (P04); N04 passes the Windows app's. The default says unsupported. */
  sharingNative?: SharingNative;
}

export function App({ link, history, wake = false, connectNative, sharingNative }: AppProps) {
  const [native] = useState(() => connectNative ?? browserConnect());
  const [sharing] = useState(() => sharingNative ?? browserSharing());
  const [router] = useState(() =>
    createAppRouter(history ?? createBrowserHistory()),
  );
  return (
    <AppProvider link={link}>
      <ConnectNativeContext value={native}>
        <SharingProvider native={sharing}>
        <LayerProvider>
          <PrefsSync />
          <MotionRoot>
            <CanvasPortalProvider>
              <WakeGate enabled={wake}>
                <RouterProvider router={router} />
              </WakeGate>
            </CanvasPortalProvider>
          </MotionRoot>
        </LayerProvider>
        </SharingProvider>
      </ConnectNativeContext>
    </AppProvider>
  );
}
