/**
 * The root (PLAN F09): services (the link and the stores), the layer stack, one MotionConfig and
 * the router. main.tsx passes the link from linkFactory and the browser history; tests pass a
 * FakeLink and a memory history.
 */
import { createBrowserHistory, RouterProvider, type RouterHistory } from "@tanstack/react-router";
import { useState } from "react";
import type { CoreLink } from "./protocol/link/CoreLink";
import { createAppRouter } from "./routes/router";
import { AppProvider } from "./services/AppProvider";
import { LayerProvider } from "./shell/layers";
import { MotionRoot } from "./shell/MotionRoot";

export interface AppProps {
  link: CoreLink | null;
  history?: RouterHistory;
}

export function App({ link, history }: AppProps) {
  const [router] = useState(() => createAppRouter(history ?? createBrowserHistory()));
  return (
    <AppProvider link={link}>
      <LayerProvider>
        <MotionRoot>
          <RouterProvider router={router} />
        </MotionRoot>
      </LayerProvider>
    </AppProvider>
  );
}
