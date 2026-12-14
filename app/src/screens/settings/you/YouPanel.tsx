/** Settings › You (P01): the sections with real controls, in BRIEF §3's order. */
import { LockSection } from "./LockSection";
import { LookSection } from "./LookSection";
import { MemoriesSection } from "./MemoriesSection";
import { NamesSection } from "./NamesSection";
import { NotifySection } from "./NotifySection";
import { QuietSection } from "./QuietSection";
import { VoiceSection } from "./VoiceSection";
import * as s from "./you.css";

export function YouPanel() {
  return (
    <div className={s.sections}>
      <NamesSection />
      <LookSection />
      <VoiceSection />
      <QuietSection />
      <NotifySection />
      <LockSection />
      <MemoriesSection />
    </div>
  );
}
