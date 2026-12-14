import "./protocol/zodConfig";
import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { applyTheme, initialTheme } from "./design/applyTheme";
import { browserLinkEnv, createLink, watchBrowserKeyFragments } from "./services/linkFactory";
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
      <App link={link} />
    )}
  </StrictMode>,
);
