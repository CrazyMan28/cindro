/**
 * The frame (PLAN F09, BRIEF §3). It reads the window width and the place, asks layout.ts for
 * the columns, and lays out the bars around the routed page. /setup hides the bars.
 */
import { Outlet } from "@tanstack/react-router";
import { ApprovalSheet } from "../screens/overlays/ApprovalSheet";
import { BotPanelSheet, SideSlot as RoutedSide } from "../screens/panel/BotPanel";
import { TeamColumn } from "../screens/panel/TeamColumn";
import { type UIEvent, useMemo, useRef, useState } from "react";
import { useSideOpen } from "../services/home";
import { ActivityRail, SideSlot } from "./ActivityRail";
import { CindroSheetLayer } from "./CindroFace";
import { AskBar } from "./AskBar";
import { BottomBar, CompactStrip } from "./BottomBar";
import { useGoKeys, useScreen, useSideKey, useWindowWidth } from "./hooks";
import { LayerHostContext } from "./layerStack";
import { NowSheet } from "./NowSheet";
import { SideContext } from "./side";
import { layout, SIZES } from "./layout";
import * as s from "./shell.css";
import { useStageRedirect } from "../services/onboarding";
import { Toaster } from "./Toaster";
import { TopBar } from "./TopBar";
import { useUrlLayer } from "./urlLayer";

/** Marks the centre column once it scrolls, so its content fades under the top bar (S02 UI 22). */
function markScrolled(e: UIEvent<HTMLElement>) {
  const el = e.currentTarget;
  const scrolled = String(el.scrollTop > 0);
  if (el.dataset.scrolled !== scrolled) el.dataset.scrolled = scrolled;
}

export function Shell() {
  const width = useWindowWidth();
  const screen = useScreen();
  const [sideOpen, toggleSide] = useSideOpen();
  const l = layout(width, { screen, sideOpen });
  const full = l.cls === "large" ? SIZES.sideLarge : SIZES.sideExpanded;
  const compact = l.bar === "bottom";
  const nowSheet = useUrlLayer("now");
  useGoKeys();
  useSideKey(l.side, toggleSide, () => { nowSheet.open(true); });
  useStageRedirect();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const bare = l.bar === "none";
  const pageTop = useRef<HTMLElement>(null);
  const pill = useRef<HTMLButtonElement>(null);
  const side = useMemo(() => ({ kind: l.side, open: sideOpen, toggle: toggleSide, pill }), [l.side, sideOpen, toggleSide]);

  return (
    <LayerHostContext.Provider value={host}>
      <SideContext.Provider value={side}>
        <div className={s.app} data-size={l.cls} data-screen={screen}>
          {l.bar === "top" && <TopBar cls={l.cls} />}
          {compact && <CompactStrip />}
          <div className={s.centerWrap}>
            {l.columns.map((c) =>
              c.name === "center" ? (
                <main key="center" ref={pageTop} className={s.column.center} style={{ width: c.width }} data-region="center" onScroll={markScrolled}>
                  <Outlet />
                </main>
              ) : (
                <aside key={c.name} className={s.column[c.name]} style={{ width: c.width }} data-region={c.name === "side" ? "side" : "chat-list"}>
                  {/* The side column: a bot's panel on its page (S08), else the activity rail; folded, the face strip (S07). */}
                  {c.name === "side" && (
                    <SideSlot open={c.width > SIZES.sideCollapsed} width={full}>
                      <RoutedSide fallback={<ActivityRail />} />
                    </SideSlot>
                  )}
                  {c.name === "chatList" && <TeamColumn />}
                </aside>
              ),
            )}
            {/* In a bot's chat the composer takes the floating ask's place (nothing floats over it). */}
            {compact && screen !== "bot" && <AskBar floating />}
          </div>
          {compact && <BottomBar />}
          <Toaster />
          <ApprovalSheet compact={compact} />
          <NowSheet compact={compact} sheet={l.side !== "column"} />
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
