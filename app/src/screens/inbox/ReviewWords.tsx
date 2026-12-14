/**
 * P08: what a bot wants to keep, in words. A memory change shows what it was and what it would
 * be (the "was" read from Core now); forgetting says what goes; a new skill shows its name and
 * words, or, when it would overwrite one, what it replaces. The method name, the session and
 * other payload keys are never shown.
 */
import { inbox as t, memoryWords as w } from "../../copy/strings";
import type { Proposal } from "../../protocol/contractA/methods/inbox";
import { reviewText } from "../../services/inbox";
import type { ReviewView } from "../../services/memory";
import * as s from "./inbox.css";

function WasNow({ was, now }: { was: string | undefined; now: string }) {
  return (
    <>
      {was !== undefined && (
        <p className={s.wasNow}>
          <span className={s.wasNowLabel}>{w.was}</span>
          <span className={s.was}>{was || w.nothingSaid}</span>
        </p>
      )}
      <p className={s.wasNow}>
        <span className={s.wasNowLabel}>{w.now}</span>
        <span className={s.plainTitle}>{now || w.nothingSaid}</span>
      </p>
    </>
  );
}

export function ReviewWords({ p, view }: { p: Proposal; view: ReviewView }) {
  switch (view.kind) {
    case "change":
      return (
        <>
          {view.state === "gone" && <p className={s.cantApply}>{w.memoryGone}</p>}
          <WasNow was={view.was} now={view.now} />
        </>
      );
    case "forget":
      if (view.state === "loading") return <p className={s.plainTitle}>{w.forgetChecking}</p>;
      if (view.state === "gone") return <p className={s.plainTitle}>{w.memoryGone}</p>;
      return <p className={s.plainTitle}>{w.forgetWhat(view.was ?? "")}</p>;
    case "newSkill":
      return <p className={s.plainTitle}>{w.newSkillWhat(view.name, view.what)}</p>;
    case "replaceSkill":
      return (
        <>
          <p className={s.plainTitle}>{w.replaceSkill(view.name)}</p>
          <WasNow was={view.was} now={view.now} />
        </>
      );
    case "skillChange":
      return (
        <>
          <p className={s.plainTitle}>{w.skillChange(view.name)}</p>
          <p className={s.cantApply}>{w.cantApply}</p>
        </>
      );
    case "other":
      return <p className={s.plainTitle}>{reviewText(p) || t.review.other}</p>;
  }
}
