/**
 * Safety's security switches (S12, X5; P01's Lock): a Toggle3 that waits for your phone (your
 * fingerprint on a phone) while Core holds the change, with one live note under it. With no independent approver
 * yet, the note's fix is in place: set a recovery PIN here, and the change is sent again and OK'd
 * with it. The PIN lives only in the SecureFields until Save reads it.
 */
import { useState } from "react";
import { cards, settings as copy, ui, you } from "../../copy/strings";
import { usePlaces } from "../../services/folders";
import { useServices } from "../../services/services";
import { type ComputerNote, type SecurityKey, useNoCore, useSecurityToggle } from "../../services/settings";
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

/** Each security switch's words: the switch, and why it may wait for a second OK. */
const SWITCHES: Record<"computer" | "lock", { key: SecurityKey; label: string; why?: string }> = {
  computer: { key: "let_jarvis_use_computer", label: copy.computerToggle },
  lock: { key: "auth_lock_enabled", label: you.lockToggle, why: you.lockWhy },
};

export function SecurityRow({ kind }: { kind: "computer" | "lock" }) {
  const words = SWITCHES[kind];
  const t = useSecurityToggle(words.key);
  const { link } = useServices();
  const core = usePlaces().core;
  // On a phone or another computer, the computer switch is for the computer Core runs on (P06 review fix).
  const elsewhere = kind === "computer" && (link?.role ?? "admin") !== "admin";
  const label = elsewhere ? copy.computerToggleOn(core) : words.label;
  const [pinOpen, setPinOpen] = useState(false);
  const noCore = useNoCore();
  const note = t.note;
  const tone = note?.kind === "refused" ? note.tone : note ? TONE[note.kind] : undefined;
  return (
    <li className={`${s.rowItem} ${s.toggleItem}`} data-row={kind}>
      {t.value ? (
        <Toggle3 label={label} value={t.value} busy={t.busy} waiting={link?.role === "phone" ? ui.waitingForFingerprint : ui.waitingForPhone} onChange={t.set} />
      ) : noCore ? (
        // Core never said: no switch to press, and no skeleton promising it will.
        <span className={s.rowText}>
          <span>{label}</span>
          <span className={s.rowLine}>{copy.notConnected}</span>
        </span>
      ) : (
        <span className={s.switchWait} aria-hidden="true">
          <span className={s.switchWaitTrack} />
          <span className={s.summaryWait} />
        </span>
      )}
      {elsewhere && <p className={s.note}>{copy.computerToggleHint}</p>}
      {words.why && <p className={s.note}>{words.why}</p>}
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
