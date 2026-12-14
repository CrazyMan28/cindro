/**
 * Standing OKs (P06): what a bot may do without asking each time, because you chose Always on an
 * ask, in plain words. Revoke says what it will do first (`grants.revoke`); a new one only comes
 * from an ask. Focus moves to the next OK once one goes.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { connected as common, safety as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { useBotNames } from "../../../services/folders";
import { type StandingOk, useChange, useStandingOks, when } from "../../../services/safety";
import * as c from "../connected/connected.css";
import { Fold, Said } from "./parts";

export function OksSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const bots = useBotNames();
  const client = useQueryClient();
  const nameOf = (id: string) => bots.find((b) => b.id === id)?.name ?? id;
  const oks = useStandingOks(nameOf, when);
  const revoke = useChange("grants.revoke", [qk.standingOks(), qk.policyMode()]);
  const [done, setDone] = useState<string | undefined>(undefined);
  const list = useRef<HTMLUListElement>(null);
  const hint = useRef<HTMLParagraphElement>(null);
  // Once a revoked OK leaves the list, focus goes to the OK now in its place, else the hint.
  const gone = useRef<{ key: string; at: number } | undefined>(undefined);
  const keys = (oks ?? []).map((x) => x.key).join("|");
  useEffect(() => {
    const g = gone.current;
    if (!g || keys.split("|").includes(g.key)) return;
    gone.current = undefined;
    const buttons = list.current?.querySelectorAll<HTMLElement>("[data-revoke]") ?? [];
    (buttons[Math.min(g.at, buttons.length - 1)] ?? hint.current)?.focus();
  }, [keys]);
  let line: string | undefined;
  if (oks) line = oks.length > 0 ? copy.oks.count(oks.length) : copy.oks.none;
  return (
    <Fold
      row="standingOks"
      title={copy.titles.oks}
      line={line}
      open={open}
      onToggle={onToggle}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.standingOks() }); }}
    >
      {oks && oks.length > 0 && (
        <ul ref={list} className={c.list} aria-label={copy.titles.oks}>
          {oks.map((ok, i) => (
            <Ok
              key={ok.key}
              ok={ok}
              busy={revoke.busy}
              onRevoke={() => {
                setDone(ok.done);
                gone.current = { key: ok.key, at: i };
                void revoke.run(ok.revoke);
              }}
            />
          ))}
        </ul>
      )}
      <p ref={hint} className={c.hint} tabIndex={-1}>
        {copy.oks.hint}
      </p>
      <Said outcome={revoke.outcome} onAgain={revoke.again} savedWords={done} />
    </Fold>
  );
}

function Ok({ ok, busy, onRevoke }: { ok: StandingOk; busy: boolean; onRevoke: () => void }) {
  const [sure, setSure] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <li className={c.item}>
      <div className={c.itemHead}>
        <span className={c.line}>{ok.line}</span>
        <button ref={trigger} type="button" className={c.small} data-revoke="" aria-expanded={sure} aria-label={ok.label} onClick={() => { setSure((x) => !x); }}>
          {copy.oks.revoke}
        </button>
      </div>
      {sure && (
        <>
          <p className={c.line}>{ok.effect}</p>
          <div className={c.buttons}>
            <button
              type="button"
              className={c.danger}
              aria-disabled={busy || undefined}
              onClick={() => {
                if (busy) return;
                setSure(false);
                onRevoke();
              }}
            >
              {copy.oks.revokeIt}
            </button>
            <button
              type="button"
              className={c.quiet}
              onClick={() => {
                setSure(false);
                trigger.current?.focus();
              }}
            >
              {common.cancel}
            </button>
          </div>
        </>
      )}
    </li>
  );
}
