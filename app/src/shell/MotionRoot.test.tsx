/** F09: the reduced-motion MotionConfig (ARCHITECTURE 6.2): Cindro's setting or the OS's. */
import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const seen: string[] = [];
const groups: number[] = [];
vi.mock("motion/react", async (orig) => ({
  ...(await orig<typeof import("motion/react")>()),
  MotionConfig: ({ reducedMotion, children }: { reducedMotion: string; children: ReactNode }) => {
    seen.push(reducedMotion);
    return children;
  },
  LayoutGroup: ({ children }: { children: ReactNode }) => {
    groups.push(1);
    return children;
  },
}));

const { MotionRoot } = await import("./MotionRoot");

afterEach(() => {
  seen.length = 0;
  delete document.documentElement.dataset.motion;
  vi.unstubAllGlobals();
});

function stubMedia(matches: boolean) {
  const fns = new Set<() => void>();
  const mql = { matches, addEventListener: (_: string, f: () => void) => fns.add(f), removeEventListener: (_: string, f: () => void) => fns.delete(f) };
  vi.stubGlobal("matchMedia", (q: string) => ({ ...mql, media: q }));
  return { flip(m: boolean) { mql.matches = m; for (const f of fns) f(); } };
}

describe("MotionRoot", () => {
  it("wraps the app in one LayoutGroup for shared-element moves (ARCHITECTURE 6.2)", () => {
    stubMedia(false);
    groups.length = 0;
    render(<MotionRoot><p>x</p></MotionRoot>);
    expect(groups.length).toBeGreaterThan(0);
  });

  it("full motion by default", () => {
    stubMedia(false);
    render(<MotionRoot><p>x</p></MotionRoot>);
    expect(seen.at(-1)).toBe("never");
  });

  it("Cindro's own setting (data-motion=reduced) reduces it", () => {
    stubMedia(false);
    document.documentElement.dataset.motion = "reduced";
    render(<MotionRoot><p>x</p></MotionRoot>);
    expect(seen.at(-1)).toBe("always");
  });

  it("follows the OS setting live", () => {
    const m = stubMedia(false);
    render(<MotionRoot><p>x</p></MotionRoot>);
    expect(seen.at(-1)).toBe("never");
    act(() => { m.flip(true); });
    expect(seen.at(-1)).toBe("always");
  });

  it("follows Cindro's setting live", async () => {
    stubMedia(false);
    render(<MotionRoot><p>x</p></MotionRoot>);
    await act(async () => {
      document.documentElement.dataset.motion = "reduced";
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(seen.at(-1)).toBe("always");
  });
});
