/**
 * Settings › You (P01): the sections with real controls, in BRIEF §3's order, kept short (about ten
 * things to touch); the rarer ones (Detail, Motion, this device's notifications) fold under "More
 * about you" (BRIEF §2.4). The open-Cindro lock is a security switch and lives in Safety.
 */
import { useId, useState } from "react";
import { you as t } from "../../../copy/strings";
import { Button } from "../../../ui/Button";
import { LookSection } from "./LookSection";
import { MoreSection } from "./MoreSection";
import { NamesSection } from "./NamesSection";
import { NotifySection } from "./NotifySection";
import { QuietSection } from "./QuietSection";
import { VoiceSection } from "./VoiceSection";
import * as s from "./you.css";

export function YouPanel() {
  const moreId = useId();
  const [more, setMore] = useState(false);
  return (
    <div className={s.sections}>
      <NamesSection />
      <LookSection />
      <VoiceSection />
      <QuietSection />
      <NotifySection />
      <Button
        variant="quiet"
        className={s.moreButton}
        aria-expanded={more}
        aria-controls={more ? moreId : undefined}
        onClick={() => {
          setMore(!more);
        }}
      >
        {t.more}
      </Button>
      {more && <MoreSection id={moreId} />}
    </div>
  );
}
