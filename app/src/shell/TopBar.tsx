/** The desktop top bar (BRIEF §3): Home · Team · Inbox, the ask bar, then status (the mode chip, device dots, the pill and latency; S01), STOP, the face. */
import { shell } from "../copy/strings";
import { AskBar } from "./AskBar";
import { CindroFace } from "./CindroFace";
import { DeviceDots } from "./DeviceDots";
import { LatencyLabel } from "./LatencyLabel";
import type { SizeClass } from "./layout";
import { LivePill } from "./LivePill";
import { ModeChip } from "./ModeChip";
import { NavLinks } from "./NavLinks";
import { NowPill } from "./NowPill";
import * as s from "./shell.css";
import { StopButton } from "./StopButton";

/** On medium the ask bar and the status take their short words; STOP and the face never move. */
export function TopBar({ cls }: { cls: SizeClass }) {
  const medium = cls === "medium";
  return (
    <header className={s.topBar} data-region="top-bar">
      <nav aria-label={shell.mainNav} data-bar="top" className={s.navWrap}>
        <NavLinks bar="top" />
      </nav>
      <AskBar floating={false} short={medium} />
      <div className={s.right}>
        <NowPill />
        <ModeChip />
        <DeviceDots />
        <LivePill compact={medium} />
        <LatencyLabel />
        <div className={s.fixed}>
          <StopButton />
        </div>
        <CindroFace compact={false} />
      </div>
    </header>
  );
}
