import "./protocol/zodConfig";
import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { applyTheme, initialTheme } from "./design/applyTheme";
import { browserLinkEnv, createConnectNative, createLink, tauriWindowLabel, wakeOnStart, watchBrowserKeyFragments } from "./services/linkFactory";
import "./design/global.css";
import "./design/tokens.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("Cindro: the #root element is missing from index.html");
}

const params = new URLSearchParams(window.location.search);
applyTheme(initialTheme(window.location.search));

// Read (and wipe) the dev-link fragment before the router sees the URL.
const linkEnv = browserLinkEnv();
const link = createLink(linkEnv);
const connectNative = createConnectNative(linkEnv, navigator.userAgent);
// The app opens on the wake (S01) in its main window on a plain start; deep links, other windows
// and `?nowake` skip it. The browser build (dev, e2e) shows it only when asked, with `?wake`.
const wake = wakeOnStart({ tauri: linkEnv.tauri, pathname: window.location.pathname, search: window.location.search, windowLabel: tauriWindowLabel() });
watchBrowserKeyFragments(linkEnv);

// Visual stories exist only in the test bundle (VITE_GALLERY=1); release builds drop this branch.
const Gallery =
  import.meta.env.VITE_GALLERY === "1" && params.has("gallery")
    ? lazy(() => import("./gallery/Gallery").then((m) => ({ default: m.Gallery })))
    : null;

createRoot(container).render(
  <StrictMode>
    {Gallery ? (
      <Suspense fallback={null}>
        <Gallery />
      </Suspense>
    ) : (
      <App link={link} wake={wake} connectNative={connectNative} />
    )}
  </StrictMode>,
);
