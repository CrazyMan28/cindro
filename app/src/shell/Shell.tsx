/**
 * The frame (PLAN F09, BRIEF §3). It reads the window width and the place, asks layout.ts for
 * the columns, and lays out the bars around the routed page. /setup hides the bars.
 */
import { Outlet } from "@tanstack/react-router";
import { ApprovalSheet } from "../screens/overlays/ApprovalSheet";
import { type UIEvent, useState } from "react";
import { ActivityRail } from "./ActivityRail";
import { AskBar } from "./AskBar";
import { BottomBar, CompactStrip } from "./BottomBar";
import { useGoKeys, useScreen, useWindowWidth } from "./hooks";
import { LayerHostContext } from "./layerStack";
import { layout, SIZES } from "./layout";
import * as s from "./shell.css";
import { Toaster } from "./Toaster";
import { TopBar } from "./TopBar";

/** Marks the centre column once it scrolls, so its content fades under the top bar (S02 UI 22). */
function markScrolled(e: UIEvent<HTMLElement>) {
  const el = e.currentTarget;
  const scrolled = String(el.scrollTop > 0);
  if (el.dataset.scrolled !== scrolled) el.dataset.scrolled = scrolled;
}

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
              <main key="center" className={s.column.center} style={{ width: c.width }} data-region="center" onScroll={markScrolled}>
                <Outlet />
              </main>
            ) : (
              <aside key={c.name} className={s.column[c.name]} style={{ width: c.width }} data-region={c.name === "side" ? "side" : "chat-list"}>
                {c.name === "side" && c.width > SIZES.sideCollapsed && <ActivityRail />}
              </aside>
            ),
          )}
          {/* In a bot's chat the composer takes the floating ask's place (nothing floats over it). */}
          {compact && screen !== "bot" && <AskBar floating />}
        </div>
        {compact && <BottomBar />}
        <Toaster />
        <ApprovalSheet compact={compact} />
        {/* Open sheets and dialogs render here, after every bar, so they sit above them all. */}
        <div ref={setHost} data-region="layers" />
      </div>
    </LayerHostContext.Provider>
  );
}
