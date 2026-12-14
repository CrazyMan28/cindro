/**
 * Compact (BRIEF §3, PLAN F09): a top strip with the face, the status and STOP; the bottom bar
 * Home · Team · Inbox; the ask bar floats above it, with the Now pill (AskBar).
 */
import { shell } from "../copy/strings";
import { CindroFace } from "./CindroFace";
import { LivePill } from "./LivePill";
import { ModeChip } from "./ModeChip";
import { NavLinks } from "./NavLinks";
import * as s from "./shell.css";
import { StopButton } from "./StopButton";

export function CompactStrip() {
  return (
    <header className={s.strip} data-region="strip">
      <CindroFace compact />
      <div className={s.right}>
        <ModeChip short />
        <LivePill compact />
        <div className={s.fixed}>
          <StopButton />
        </div>
      </div>
    </header>
  );
}

export function BottomBar() {
  return (
    <nav aria-label={shell.mainNav} data-bar="bottom" className={s.bottomBar} data-region="bottom-bar">
      <NavLinks bar="bottom" />
    </nav>
  );
}
