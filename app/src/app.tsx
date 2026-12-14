/**
 * The root (PLAN F09): services (the link and the stores), the layer stack, one MotionConfig and
 * the router behind the wake gate (S01). main.tsx passes the link from linkFactory and the browser history; tests pass a
 * FakeLink and a memory history. Connect can move the app onto another Core (S01): the old
 * link's services are unmounted and the new link's mounted, with the router and the page kept.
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
import { ConnectNativeContext, leaveCore, type LinkSwitch, LinkSwitchContext } from "./services/connect";
import { SharingProvider } from "./services/devices";
import { LayerProvider } from "./shell/layers";
import { MotionRoot } from "./shell/MotionRoot";
import { PrefsSync } from "./shell/PrefsSync";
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
  const [router] = useState(() => {
    const h = history ?? createBrowserHistory();
    // No link at all: no Core can answer, so the page under the wake is Connect from the start
    // (nothing swaps under it as it plays).
    if (wake && !link && h.location.pathname !== "/connect") h.replace("/connect");
    return createAppRouter(h);
  });
  // Which link the app runs on, and how many times Connect moved it (the services' key).
  const [current, setCurrent] = useState({ link, moves: 0 });
  const switchLink: LinkSwitch = (next, { fresh }) => {
    leaveCore(current.link, next, fresh);
    setCurrent((c) => ({ link: next, moves: c.moves + 1 }));
  };
  return (
    <LinkSwitchContext value={switchLink}>
      <AppProvider key={current.moves} link={current.link}>
        <ConnectNativeContext value={native}>
          <SharingProvider native={sharing}>
            <LayerProvider>
              <PrefsSync />
              <MotionRoot>
                {/* The wake plays once per start, never again after a move. */}
                <WakeGate enabled={wake && current.moves === 0} onNeedsConnect={() => { void router.navigate({ to: "/connect", replace: true }); }}>
                  <RouterProvider router={router} />
                </WakeGate>
              </MotionRoot>
            </LayerProvider>
          </SharingProvider>
        </ConnectNativeContext>
      </AppProvider>
    </LinkSwitchContext>
  );
}
