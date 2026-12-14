/**
 * Who answers (P09): your line, "Bots answer calls", and each bot's line with whether it's ready.
 * A switch moves at once and goes back with the refusal. Turning off a line that's on a call says
 * it hangs up first. A bot with no line yet has no switch. Core's rules for bots calling you are
 * read-only words.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import type { CallLine } from "../../../protocol/contractA/methods/phone";
import { qk } from "../../../query/keys";
import { hasLine, lineName, phoneRefusal, sameBot, useCallSettings, useCallSwitch, useOnCall } from "../../../services/phone";
import * as c from "../connected/connected.css";
import { Fold } from "../safety/parts";
import { NoLines, Refused } from "./NextStep";
import * as s from "./phone.css";
import { SwitchRow } from "./SwitchRow";

export function WhoAnswersFold({ open, onToggle, onGoSetup }: { open: boolean; onToggle: () => void; onGoSetup?: (() => void) | undefined }) {
  const client = useQueryClient();
  const settings = useCallSettings();
  const sw = useCallSwitch();
  const onCall = useOnCall();
  const [asking, setAsking] = useState<CallLine | undefined>(undefined);
  const data = settings.data;
  const answer = sw.value({ kind: "answer" }, data);
  const lines = data?.bots.filter(hasLine).length ?? 0;
  const retry = () => { void client.invalidateQueries({ queryKey: qk.phoneSettings() }); };
  let line: string | undefined;
  if (data) line = copy.who.line(answer, lines);
  else if (settings.error) line = phoneRefusal(settings.error);

  const flipLine = (b: CallLine, on: boolean) => {
    if (!on && onCall.has(b.bot_id)) {
      setAsking(b);
      return;
    }
    void sw.set({ kind: "line", botId: b.bot_id }, on);
  };

  return (
    <Fold variant="inner" row="calls-answer" title={copy.who.title} line={line} open={open} onToggle={onToggle} onRetry={retry}>
      {!data ? (
        <Refused error={settings.error} onGoSetup={onGoSetup} onRetry={retry} />
      ) : (
        <>
          <p className={c.line}>{copy.who.yours(data.user_extension)}</p>
          <SwitchRow name={copy.who.answer} hint={copy.who.answerHint} on={answer} onToggle={() => { void sw.set({ kind: "answer" }, !answer); }} />
          {data.bots.length === 0 ? (
            <NoLines onGoSetup={onGoSetup} />
          ) : (
            <ul className={c.list} aria-label={copy.who.lines}>
              {data.bots.map((b) => {
                const on = sw.value({ kind: "line", botId: b.bot_id }, data);
                const name = lineName(b);
                return (
                  <li key={b.bot_id} className={c.item}>
                    <div className={c.itemHead}>
                      <div className={c.itemText}>
                        <h5 className={c.itemName}>{name}</h5>
                        <span className={c.itemSub}>
                          {hasLine(b) ? copy.who.lineOf(b.extension) : copy.who.noLine}
                          {hasLine(b) ? (
                            <>
                              {" · "}
                              <span className={s.status} data-on={b.online}>{b.online ? copy.who.ready : copy.who.notConnected}</span>
                            </>
                          ) : (
                            <>
                              {" · "}
                              {copy.who.lineLater}
                            </>
                          )}
                        </span>
                      </div>
                      {hasLine(b) && (
                        <button type="button" role="switch" aria-checked={on} aria-label={copy.who.lineSwitch(name)} className={c.switchTrack} onClick={() => { flipLine(b, !on); }}>
                          <span className={c.switchKnob} />
                        </button>
                      )}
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
          )}
          {sw.error && (
            <p role="alert" className={c.error}>
              {sw.error}
            </p>
          )}
          <p className={c.hint}>{copy.who.rules}</p>
        </>
      )}
    </Fold>
  );
}
