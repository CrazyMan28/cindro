/**
 * The frame (PLAN F09, BRIEF §3). It reads the window width and the place, asks layout.ts for
 * the columns, and lays out the bars around the routed page. /setup hides the bars.
 */
import { Outlet } from "@tanstack/react-router";
import { useState } from "react";
import { shell } from "../copy/strings";
import { AskBar } from "./AskBar";
import { BottomBar, CompactStrip } from "./BottomBar";
import { useGoKeys, useScreen, useWindowWidth } from "./hooks";
import { LayerHostContext } from "./layerStack";
import { layout, SIZES } from "./layout";
import * as s from "./shell.css";
import { Toaster } from "./Toaster";
import { TopBar } from "./TopBar";

export function Shell() {
  const width = useWindowWidth();
  const screen = useScreen();
  const l = layout(width, { screen });
  const compact = l.bar === "bottom";
  useGoKeys();
  const [host, setHost] = useState<HTMLDivElement | null>(null);

  return (
    <LayerHostContext.Provider value={host}>
      <div className={s.app} data-size={l.cls} data-screen={screen}>
        {l.bar === "top" && <TopBar cls={l.cls} />}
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
                    <p className={s.sidePlaceholder}>{shell.side.empty}</p>
                  </div>
                )}
              </aside>
            ),
          )}
          {compact && <AskBar floating />}
        </div>
        {compact && <BottomBar />}
        <Toaster />
        {/* Open sheets and dialogs render here, after every bar, so they sit above them all. */}
        <div ref={setHost} data-region="layers" />
      </div>
    </LayerHostContext.Provider>
  );
}
