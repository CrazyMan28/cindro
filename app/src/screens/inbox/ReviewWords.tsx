/**
 * P08: what a bot wants to keep, in words. A memory change shows what it was and what it would
 * be (the "was" read from Core now); forgetting says what goes; a new skill shows its name and
 * words. The method name, the session and other payload keys are never shown.
 */
import { inbox as t, memoryWords as w } from "../../copy/strings";
import type { Proposal } from "../../protocol/contractA/methods/inbox";
import { reviewText } from "../../services/inbox";
import { reviewShape, useMemoryOne } from "../../services/memory";
import * as s from "./inbox.css";

function Change({ id, now }: { id: string; now: string }) {
  const was = useMemoryOne(id);
  return (
    <>
      {was && (
        <p className={s.wasNow}>
          <span className={s.wasNowLabel}>{w.was}</span>
          <span className={s.was}>{was.text}</span>
        </p>
      )}
      <p className={s.wasNow}>
        <span className={s.wasNowLabel}>{w.now}</span>
        <span className={s.plainTitle}>{now}</span>
      </p>
    </>
  );
}

function Forget({ id }: { id: string }) {
  const m = useMemoryOne(id);
  return <p className={s.plainTitle}>{m ? w.forgetWhat(m.text) : t.review.other}</p>;
}

export function ReviewWords({ p }: { p: Proposal }) {
  const shape = reviewShape(p.payload);
  switch (shape.kind) {
    case "change":
      return <Change id={shape.id} now={shape.now} />;
    case "forget":
      return <Forget id={shape.id} />;
    case "newSkill":
      return <p className={s.plainTitle}>{w.newSkillWhat(shape.name, shape.what)}</p>;
    case "skillChange":
      return (
        <>
          <p className={s.plainTitle}>{w.skillChange(shape.name)}</p>
          <p className={s.cantApply}>{w.cantApply}</p>
        </>
      );
    case "other":
      return <p className={s.plainTitle}>{reviewText(p)}</p>;
  }
}

