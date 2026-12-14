/**
 * Who answers (P09): your line, "Bots answer calls", and each bot's line with whether it's ready.
 * A switch moves at once and goes back with the refusal. Turning off a line that's on a call says
 * it hangs up first. Core's rules for bots calling you are read-only words.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import type { CallLine } from "../../../protocol/contractA/methods/phone";
import { qk } from "../../../query/keys";
import { hasLine, lineName, sameBot, useCallSettings, useCallSwitch, useOnCall } from "../../../services/phone";
import * as c from "../connected/connected.css";
import { Fold } from "../safety/parts";
import * as s from "./phone.css";

export function WhoAnswersFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const settings = useCallSettings();
  const sw = useCallSwitch();
  const onCall = useOnCall();
  const [asking, setAsking] = useState<CallLine | undefined>(undefined);
  const data = settings.data;
  const answer = sw.value({ kind: "answer" }, data);
  const lines = data?.bots.filter(hasLine).length ?? 0;
  const line = data ? copy.who.line(answer, lines) : undefined;

  const flipLine = (b: CallLine, on: boolean) => {
    if (!on && onCall.has(b.bot_id)) {
      setAsking(b);
      return;
    }
    void sw.set({ kind: "line", botId: b.bot_id }, on);
  };

  return (
    <Fold row="calls-answer" title={copy.who.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.phoneSettings() }); }}>
      <p className={c.line}>{copy.who.yours(data?.user_extension ?? "100")}</p>
      <div className={s.toggleRow}>
        <div className={s.toggleText}>
          <span className={s.toggleName}>{copy.who.answer}</span>
          <span className={c.hint}>{copy.who.answerHint}</span>
        </div>
        <button type="button" role="switch" aria-checked={answer} aria-label={copy.who.answer} className={c.switchTrack} onClick={() => { void sw.set({ kind: "answer" }, !answer); }}>
          <span className={c.switchKnob} />
        </button>
      </div>
      <ul className={c.list} aria-label={copy.who.lines}>
        {(data?.bots ?? []).map((b) => {
          const on = sw.value({ kind: "line", botId: b.bot_id }, data);
          const name = lineName(b);
          return (
            <li key={b.bot_id} className={c.item}>
              <div className={c.itemHead}>
                <div className={c.itemText}>
                  <h5 className={c.itemName}>{name}</h5>
                  <span className={c.itemSub}>
                    {hasLine(b) ? copy.who.lineOf(b.extension) : copy.who.noLine}
                    {hasLine(b) && (
                      <>
                        {" · "}
                        <span className={s.status} data-on={b.online}>{b.online ? copy.who.ready : copy.who.notConnected}</span>
                      </>
                    )}
                  </span>
                </div>
                <button type="button" role="switch" aria-checked={on} aria-label={copy.who.lineSwitch(name)} className={c.switchTrack} onClick={() => { flipLine(b, !on); }}>
                  <span className={c.switchKnob} />
                </button>
              </div>
              {sameBot(asking, b) && (
                <>
                  <p className={c.line}>{copy.who.onCall(name)}</p>
                  <div className={c.buttons}>
                    <button
                      type="button"
                      className={c.danger}
                      onClick={() => {
                        setAsking(undefined);
                        void sw.set({ kind: "line", botId: b.bot_id }, false);
                      }}
                    >
                      {copy.who.hangUp}
                    </button>
                    <button type="button" className={c.quiet} onClick={() => { setAsking(undefined); }}>
                      {copy.cancel}
                    </button>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {sw.error && (
        <p role="alert" className={c.error}>
          {sw.error}
        </p>
      )}
      <p className={c.hint}>{copy.who.rules}</p>
    </Fold>
  );
}
