import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import { afterEach } from "vitest";

// Component tests check what is on screen, not how it moves: every motion finishes at once
// (exits unmount straight away). happy-dom's Web Animations also break motion's pooled finish.
// The e2e and visual specs run the real motion in Chromium.
MotionGlobalConfig.skipAnimations = true;

afterEach(() => {
  cleanup();
  // The app saves its Query cache to localStorage; one test's save must not seed the next.
  localStorage.clear();
});
