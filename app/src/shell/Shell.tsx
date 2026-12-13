/**
 * The frame (PLAN F09, BRIEF §3). It reads the window width and the place, asks layout.ts for
 * the columns, and lays out the bars around the routed page. /setup hides the bars.
 */
import { Outlet } from "@tanstack/react-router";
import { AskBar } from "./AskBar";
import { BottomBar, CompactStrip } from "./BottomBar";
import { useScreen, useWindowWidth } from "./hooks";
import { shell } from "../copy/strings";
import { layout, SIZES } from "./layout";
import { NowPill } from "./NowPill";
import * as s from "./shell.css";
import { Toaster } from "./Toaster";
import { TopBar } from "./TopBar";

export function Shell() {
  const width = useWindowWidth();
  const screen = useScreen();
  const l = layout(width, { screen });
  const compact = l.bar === "bottom";

  return (
    <div className={s.app} data-size={l.cls} data-screen={screen}>
      {l.bar === "top" && <TopBar />}
      {compact && <CompactStrip />}
      <div className={s.centerWrap}>
        {l.columns.map((c) =>
          c.name === "center" ? (
            <main key="center" className={s.column.center} style={{ width: c.width }} data-region="center">
              <Outlet />
            </main>
          ) : (
            <aside key={c.name} className={s.column[c.name]} style={{ width: c.width }} data-region={c.name === "side" ? "side" : "chat-list"}>
              {c.name === "side" && c.width > SIZES.sideCollapsed && (
                <div className={s.sidePanel}>
                  <h2 className={s.sectionTitle}>{shell.side.title}</h2>
                  <p className={s.sectionEmpty}>{shell.side.empty}</p>
                </div>
              )}
            </aside>
          ),
        )}
        {compact && (
          <>
            <NowPill />
            <AskBar floating />
          </>
        )}
      </div>
      {compact && <BottomBar />}
      <Toaster />
    </div>
  );
}
