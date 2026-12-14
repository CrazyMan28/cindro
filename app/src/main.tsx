import "./protocol/zodConfig";
import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { applyTheme, initialTheme } from "./design/applyTheme";
import { installPopout, tauriPopout } from "./native/popout";
import { browserLinkEnv, createConnectNative, createLink, tauriIpc, watchBrowserKeyFragments } from "./services/linkFactory";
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
// The app opens on the wake (S01); `?nowake` skips it. The browser build (dev, e2e) shows it
// only when asked, with `?wake`, so specs land straight on their page.
// A pop-out window (L03) opens straight on its card.
const popout = window.location.pathname.startsWith("/popout/");
const wake = !popout && (linkEnv.tauri ? !params.has("nowake") : params.has("wake"));
// L03: the desktop app's main window can pop cards out into their own windows.
if (linkEnv.tauri && !popout) installPopout(tauriPopout(tauriIpc));
watchBrowserKeyFragments(linkEnv);

// Visual stories exist only in the test bundle (VITE_GALLERY=1); release builds drop this branch.
const Gallery =
  import.meta.env.VITE_GALLERY === "1" && params.has("gallery")
    ? lazy(() => import("./gallery/Gallery").then((m) => ({ default: m.Gallery })))
    : null;

// The F12 decode-speed check's probe, likewise only in the test bundle (tests/e2e/frames.spec.ts).
if (import.meta.env.VITE_GALLERY === "1" && params.has("frames-probe")) {
  void import("./gallery/framesProbe").then((m) => { m.installFramesProbe(window); });
}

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
