/**
 * Safety's computer switch (S12, X5): a Toggle3 that waits for your phone (your fingerprint on a
 * phone) while Core holds the change, with one live note under it. With no independent approver
 * yet, the note's fix is in place: set a recovery PIN here, and the change is sent again and OK'd
 * with it. The PIN lives only in the SecureFields until Save reads it.
 */
import { useState } from "react";
import { cards, settings as copy, ui } from "../../copy/strings";
import { useServices } from "../../services/services";
import { type ComputerNote, useComputerToggle, useNoCore } from "../../services/settings";
import { Button } from "../../ui/Button";
import { usePinPair } from "../../ui/pinPair";
import { SecureField } from "../../ui/SecureField";
import { Toggle3 } from "../../ui/Toggle3";
import * as s from "./settings.css";

const TONE: Record<ComputerNote["kind"], string> = { pin: "needs", refused: "failed", error: "failed" };

function NoteWords({ note, want }: { note: ComputerNote; want: boolean | undefined }) {
  if (note.kind === "pin") return <>{copy.needsPin}</>;
  if (note.kind === "error") return <>{note.why}</>;
  return (
    <>
      <span className={s.noteLine}>{copy.refused(want ?? true)}</span>
      {note.why && <span className={s.noteLine}>{note.why}</span>}
    </>
  );
}

function SetPin({ on, onSave }: { on: boolean; onSave: (pin: string) => void }) {
  const [first, again, pair] = usePinPair();
  return (
    <div className={s.pinForm}>
      <p className={s.note}>{cards.sheet.setPinBody}</p>
      <SecureField ref={first} label={cards.sheet.newPin} numeric onShape={pair.onFirst} />
      <SecureField ref={again} label={cards.sheet.again} numeric onShape={pair.onAgain} />
      {pair.mismatch && <p role="alert" className={s.refusal}>{cards.sheet.mismatch}</p>}
      <Button
        variant="primary"
        disabled={!pair.ready}
        onClick={() => {
          const pin = pair.take();
          if (pin) onSave(pin);
        }}
      >
        {copy.savePin(on)}
      </Button>
    </div>
  );
}

export function ComputerRow() {
  const t = useComputerToggle();
  const { link } = useServices();
  const [pinOpen, setPinOpen] = useState(false);
  const noCore = useNoCore();
  const note = t.note;
  const tone = note?.kind === "refused" ? note.tone : note ? TONE[note.kind] : undefined;
  return (
    <li className={`${s.rowItem} ${s.toggleItem}`} data-row="computer">
      {t.value ? (
        <Toggle3 label={copy.computerToggle} value={t.value} busy={t.busy} waiting={link?.role === "phone" ? ui.waitingForFingerprint : ui.waitingForPhone} onChange={t.set} />
      ) : noCore ? (
        // Core never said: no switch to press, and no skeleton promising it will.
        <span className={s.rowText}>
          <span>{copy.computerToggle}</span>
          <span className={s.rowLine}>{copy.notConnected}</span>
        </span>
      ) : (
        <span className={s.switchWait} aria-hidden="true">
          <span className={s.switchWaitTrack} />
          <span className={s.summaryWait} />
        </span>
      )}
      {/* One live region, always there, so a screen reader hears each change of its words. */}
      <p className={s.status} role="status" data-tone={tone}>
        {note && <NoteWords note={note} want={t.want} />}
      </p>
      {note?.kind === "pin" && !pinOpen && (
        <Button variant="primary" onClick={() => { setPinOpen(true); }}>{copy.setPin}</Button>
      )}
      {note?.kind === "pin" && pinOpen && (
        <SetPin
          on={t.want ?? true}
          onSave={(pin) => {
            setPinOpen(false);
            t.setPinAndSend(pin);
          }}
        />
      )}
      {note?.kind === "refused" && note.tone === "ran_out" && (
        <Button variant="secondary" onClick={t.again}>{copy.askAgain}</Button>
      )}
    </li>
  );
}
