import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { applyTheme } from "./design/applyTheme";
import "./design/global.css";
import "./design/tokens.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("Cindro: the #root element is missing from index.html");
}

const params = new URLSearchParams(window.location.search);
const theme = params.get("theme");
applyTheme(theme === "light" || theme === "dark" ? theme : "system");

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
      <App />
    )}
  </StrictMode>,
);
