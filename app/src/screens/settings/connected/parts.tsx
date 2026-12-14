/** What both Connected sections show under a call. */
import type { ReactNode } from "react";
import { connected as copy } from "../../../copy/strings";
import { type HeldCall, useAskWords } from "../../../services/connected";
import * as s from "./connected.css";

/**
 * What a call left to say, in regions that are always there (a screen reader hears what lands):
 * who it waits for (unless its switch says so) and why, that you said no, or why it failed — with a fix where there is one.
 */
export function Outcome({ call, saidNo = copy.saidNo, extra, switchSays = false }: { call: HeldCall; saidNo?: string; extra?: ReactNode; switchSays?: boolean }) {
  const ask = useAskWords();
  return (
    <>
      <div role="status" className={s.live}>
        {/* A switch says who it waits for itself (Toggle3). */}
        {call.waiting && !switchSays && <p className={s.waiting}>{call.waiting}</p>}
        {call.waiting && call.why && <p className={s.hint}>{call.why}</p>}
        {call.saidNo && <p className={s.line}>{saidNo}</p>}
      </div>
      <div role="alert" className={s.live}>
        {call.error && <p className={s.error}>{call.error}</p>}
        {extra}
      </div>
      {call.code === "independent_authorization_required" && (
        <div className={s.buttons}>
          <button type="button" className={s.small} onClick={() => { ask(copy.pinAsk); }}>
            {copy.pinFix}
          </button>
        </div>
      )}
    </>
  );
}
