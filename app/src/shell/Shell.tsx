/**
 * The frame (PLAN F09, BRIEF §3). It reads the window width and the place, asks layout.ts for
 * the columns, and lays out the bars around the routed page. /setup hides the bars.
 */
import { Outlet } from "@tanstack/react-router";
import { ApprovalSheet } from "../screens/overlays/ApprovalSheet";
import { BotPanelSheet, SideSlot } from "../screens/panel/BotPanel";
import { TeamColumn } from "../screens/panel/TeamColumn";
import { useMemo, useRef, useState } from "react";
import { CindroSheetLayer } from "./CindroFace";
import { ActivityRail } from "./ActivityRail";
import { AskBar } from "./AskBar";
import { BottomBar, CompactStrip } from "./BottomBar";
import { useGoKeys, useScreen, useWindowWidth } from "./hooks";
import { LayerHostContext } from "./layerStack";
import { NowSheet } from "./NowSheet";
import { SideContext } from "./side";
import { layout, SIZES } from "./layout";
import * as s from "./shell.css";
import { useStageRedirect } from "../services/onboarding";
import { Toaster } from "./Toaster";
import { TopBar } from "./TopBar";

export function Shell() {
  const width = useWindowWidth();
  const screen = useScreen();
  const [sideOpen, setSideOpen] = useState(true);
  const l = layout(width, { screen, sideOpen });
  const compact = l.bar === "bottom";
  useGoKeys();
  useStageRedirect();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const bare = l.bar === "none";
  const pageTop = useRef<HTMLElement>(null);
  const side = useMemo(() => ({ kind: l.side, open: sideOpen, toggle: () => { setSideOpen((o) => !o); } }), [l.side, sideOpen]);

  return (
    <LayerHostContext.Provider value={host}>
      <SideContext.Provider value={side}>
        <div className={s.app} data-size={l.cls} data-screen={screen}>
          {l.bar === "top" && <TopBar cls={l.cls} />}
          {compact && <CompactStrip />}
          <div className={s.centerWrap}>
            {l.columns.map((c) =>
              c.name === "center" ? (
                <main key="center" ref={pageTop} className={s.column.center} style={{ width: c.width }} data-region="center">
                  <Outlet />
                </main>
              ) : (
                <aside key={c.name} className={s.column[c.name]} style={{ width: c.width }} data-region={c.name === "side" ? "side" : "chat-list"}>
                  {c.name === "side" && c.width > SIZES.sideCollapsed && <SideSlot fallback={<ActivityRail />} />}
                  {c.name === "chatList" && <TeamColumn />}
                </aside>
              ),
            )}
            {compact && <AskBar floating />}
          </div>
          {compact && <BottomBar />}
          <Toaster />
          <ApprovalSheet compact={compact} />
          <NowSheet compact={compact} sheet={l.side === "sheet"} />
          {/* With no bars (setup), the page itself hosts the Cindro sheet and a bot's panel as sheets. */}
          <BotPanelSheet compact={compact || (bare && l.cls === "compact")} sheet={l.side === "sheet" || bare} />
          {bare && <CindroSheetLayer compact={l.cls === "compact"} from={pageTop} />}
          {/* Open sheets and dialogs render here, after every bar, so they sit above them all. */}
          <div ref={setHost} data-region="layers" />
        </div>
      </SideContext.Provider>
    </LayerHostContext.Provider>
  );
}
