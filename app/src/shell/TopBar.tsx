/** The desktop top bar (BRIEF §3): Home · Team · Inbox, the ask bar, then status, STOP, the face. */
import { shell } from "../copy/strings";
import { AskBar } from "./AskBar";
import { CindroFace } from "./CindroFace";
import { LivePill } from "./LivePill";
import { NavLinks } from "./NavLinks";
import { NowPill } from "./NowPill";
import * as s from "./shell.css";
import { StopButton } from "./StopButton";

export function TopBar() {
  return (
    <header className={s.topBar} data-region="top-bar">
      <nav aria-label={shell.mainNav} data-bar="top">
        <NavLinks bar="top" />
      </nav>
      <AskBar floating={false} />
      <div className={s.spacer} />
      <div className={s.right}>
        <NowPill />
        <LivePill />
        <StopButton />
        <CindroFace compact={false} />
      </div>
    </header>
  );
}
