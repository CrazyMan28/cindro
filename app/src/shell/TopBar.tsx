/**
 * The desktop top bar (BRIEF §3): Home · Team · Inbox, the ask bar, then the status in three
 * groups (S01): the mode; the devices with the connection (its round trip inside the pill); STOP
 * with the face.
 */
import { shell } from "../copy/strings";
import { AskBar } from "./AskBar";
import { CindroFace } from "./CindroFace";
import { DeviceDots } from "./DeviceDots";
import type { SizeClass } from "./layout";
import { LivePill } from "./LivePill";
import { ModeChip } from "./ModeChip";
import { NavLinks } from "./NavLinks";
import { NowPill } from "./NowPill";
import * as s from "./shell.css";
import { StopButton } from "./StopButton";

/** On medium the ask bar, the mode and the pill take their short words; STOP and the face never move. */
export function TopBar({ cls }: { cls: SizeClass }) {
  const medium = cls === "medium";
  return (
    <header className={s.topBar} data-region="top-bar">
      <nav aria-label={shell.mainNav} data-bar="top" className={s.navWrap}>
        <NavLinks bar="top" />
      </nav>
      <AskBar floating={false} short={medium} />
      <div className={s.right}>
        <div className={s.statusGroup} data-status-group="mode">
          <NowPill />
          <ModeChip short={medium} />
        </div>
        <div className={s.linkGroup} data-status-group="link">
          <DeviceDots />
          <LivePill compact={medium} />
        </div>
        <div className={s.statusGroup} data-status-group="stop">
          <div className={s.fixed}>
            <StopButton />
          </div>
          <CindroFace compact={false} />
        </div>
      </div>
    </header>
  );
}
