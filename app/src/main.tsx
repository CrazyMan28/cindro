import "./protocol/zodConfig";
import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { applyTheme, initialTheme } from "./design/applyTheme";
import { THEME_KEY } from "./shell/PrefsSync";
import { browserLinkEnv, createConnectNative, createLink, watchBrowserKeyFragments } from "./services/linkFactory";
import "./design/global.css";
import "./design/tokens.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("Cindro: the #root element is missing from index.html");
}

const params = new URLSearchParams(window.location.search);
// The theme Core gave last time on this device (PrefsSync), so a light user never sees a dark frame.
const savedTheme = (() => {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
})();
applyTheme(initialTheme(window.location.search, savedTheme));

// Read (and wipe) the dev-link fragment before the router sees the URL.
const linkEnv = browserLinkEnv();
const link = createLink(linkEnv);
const connectNative = createConnectNative(linkEnv, navigator.userAgent);
// The app opens on the wake (S01); `?nowake` skips it. The browser build (dev, e2e) shows it
// only when asked, with `?wake`, so specs land straight on their page.
const wake = linkEnv.tauri ? !params.has("nowake") : params.has("wake");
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
