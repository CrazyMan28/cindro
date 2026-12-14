/**
 * F09: the frame's layout math (PLAN F09, BRIEF §3): no Spine; columns add up to the window at
 * every width; never a fourth column; the Dock (540) is the compact layout.
 */
import { describe, expect, it } from "vitest";
import { layout, sizeClass, type Screen } from "./layout";

const sum = (w: number, screen: Screen, sideOpen = true) => layout(w, { screen, sideOpen }).columns.reduce((a, c) => a + c.width, 0);

describe("size classes", () => {
  it.each([
    [320, "compact"], [390, "compact"], [540, "compact"], [599, "compact"],
    [600, "medium"], [1023, "medium"],
    [1024, "expanded"], [1439, "expanded"],
    [1440, "large"], [2560, "large"],
  ] as const)("%i px is %s", (w, cls) => {
    expect(sizeClass(w)).toBe(cls);
  });
});

describe("the widths add up (PLAN F09)", () => {
  it("1024: centre 704 + side 320", () => {
    expect(layout(1024, { screen: "home" }).columns).toEqual([{ name: "center", width: 704 }, { name: "side", width: 320 }]);
  });
  it("1280: centre 960 + side 320", () => {
    expect(layout(1280, { screen: "home" }).columns).toEqual([{ name: "center", width: 960 }, { name: "side", width: 320 }]);
  });
  it("1440 on a bot page: chat list 280 + centre 800 + side 360", () => {
    expect(layout(1440, { screen: "bot" }).columns).toEqual([
      { name: "chatList", width: 280 }, { name: "center", width: 800 }, { name: "side", width: 360 },
    ]);
  });
  it("1440 elsewhere has no chat list", () => {
    expect(layout(1440, { screen: "home" }).columns).toEqual([{ name: "center", width: 1080 }, { name: "side", width: 360 }]);
  });

  const screens: Screen[] = ["home", "team", "bot", "inbox", "task", "setup", "connect"];
  it("at every width and screen the columns fill the window, never four, centre ≥ 640 from expanded up", () => {
    for (let w = 320; w <= 2560; w += 7) {
      for (const screen of screens) {
        for (const sideOpen of [true, false]) {
          const l = layout(w, { screen, sideOpen });
          expect(sum(w, screen, sideOpen), `${String(w)} ${screen}`).toBe(w);
          expect(l.columns.length).toBeLessThanOrEqual(3);
          if (l.cls === "expanded" || l.cls === "large") {
            expect(l.columns.find((c) => c.name === "center")?.width ?? 0).toBeGreaterThanOrEqual(640);
          }
        }
      }
    }
  });

  it("the centre's content is at most 760 wide", () => {
    expect(layout(1920, { screen: "home" }).contentMax).toBe(760);
  });
});

describe("bars, slots and sheets", () => {
  it("compact: bottom bar, one column, side slot as a sheet", () => {
    const l = layout(390, { screen: "home" });
    expect(l).toMatchObject({ cls: "compact", bar: "bottom", side: "sheet" });
    expect(l.columns).toEqual([{ name: "center", width: 390 }]);
  });
  it("medium: top bar, one column, side slot as a 360 overlay sheet", () => {
    expect(layout(800, { screen: "home" })).toMatchObject({ cls: "medium", bar: "top", side: "sheet", sheetWidth: 360 });
  });
  it("expanded: the side slot collapses to a 56 px face column", () => {
    expect(layout(1280, { screen: "home", sideOpen: false }).columns).toEqual([{ name: "center", width: 1224 }, { name: "side", width: 56 }]);
  });
  it("the task screen and setup take the whole window; setup hides the bars", () => {
    expect(layout(1440, { screen: "task" }).columns).toEqual([{ name: "center", width: 1440 }]);
    expect(layout(1440, { screen: "setup" })).toMatchObject({ bar: "none", columns: [{ name: "center", width: 1440 }] });
    expect(layout(390, { screen: "setup" }).bar).toBe("none");
  });
  it("compact: a task (the Stage) hides the bottom bar and the floating ask, keeping the strip with STOP (L01)", () => {
    expect(layout(390, { screen: "task" })).toMatchObject({ bar: "bottom", bottomNav: false });
    expect(layout(390, { screen: "bot" }).bottomNav).toBe(true);
    expect(layout(1280, { screen: "task" }).bottomNav).toBe(false);
  });
  it("bar heights: top 56, bottom 64", () => {
    expect(layout(1280, { screen: "home" }).barHeight).toBe(56);
    expect(layout(390, { screen: "home" }).barHeight).toBe(64);
  });
  it("the Dock (540) is exactly the compact layout (BRIEF: one look everywhere)", () => {
    const strip = (w: number) => {
      const l = layout(w, { screen: "bot" });
      return { ...l, columns: l.columns.map((c) => c.name) };
    };
    expect(strip(540)).toEqual(strip(390));
  });
});
