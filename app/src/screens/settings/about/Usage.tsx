/**
 * Usage & limits (P07): tokens and turns per bot for today or this week, read again every 30 s
 * while shown (Core sends no usage event); measured vs estimated only when some were estimated;
 * by task on request; and each service's limits.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { about as copy, connected as common } from "../../../copy/strings";
import type { UsageRow } from "../../../protocol/contractA/methods/vault";
import { qk } from "../../../query/keys";
import { count, DAY_HOURS, serviceLabel, useUsage, WEEK_HOURS } from "../../../services/about";
import { useAllBots } from "../../../services/bots";
import { when } from "../../../services/safety";
import { limitLine, useChatgpt, useChatgptLimits } from "../../../services/vault";
import { Segmented } from "../../../ui/Segmented";
import * as c from "../connected/connected.css";
import { Fold } from "../safety/parts";

type Span = "day" | "week";
const total = (rows: readonly UsageRow[]) => rows.reduce((n, r) => n + r.in_tokens + r.out_tokens, 0);

function rowWords(r: UsageRow): string {
  const parts = [copy.usage.row(count(r.in_tokens + r.out_tokens), r.turns)];
  if (r.estimated > 0) parts.push(copy.usage.split(r.reported, r.estimated));
  if (r.cost_est > 0) parts.push(copy.usage.cost(r.cost_est.toFixed(2)));
  return parts.join(" · ");
}

export function UsageSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const today = useUsage("agent", DAY_HOURS);
  const line = today.data ? copy.usage.today(count(total(today.data.rows))) : undefined;
  return (
    <Fold row="usage" title={copy.usage.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.usageAll() }); }}>
      <UsageBody />
    </Fold>
  );
}

function UsageBody() {
  const [span, setSpan] = useState<Span>("day");
  const [byTask, setByTask] = useState(false);
  const hours = span === "day" ? DAY_HOURS : WEEK_HOURS;
  const bots = useAllBots() ?? [];
  const byBot = useUsage("agent", hours);
  const tasks = useUsage("task", hours, byTask);
  const nameOf = (id: string) => bots.find((b) => b.id === id)?.name ?? id;
  const rows = byBot.data?.rows ?? [];
  return (
    <>
      <Segmented<Span>
        label={copy.usage.when}
        options={[{ id: "day", label: copy.usage.todayChoice }, { id: "week", label: copy.usage.week }]}
        value={span}
        onChange={setSpan}
      />
      {byBot.data && rows.length === 0 && <p className={c.hint}>{copy.usage.nothing}</p>}
      <ul className={c.list} aria-label={copy.usage.byBot}>
        {rows.map((r, i) => (
          <li key={r.agent ?? String(i)} className={c.item}>
            <div className={c.itemText}>
              <h5 className={c.itemName}>{nameOf(r.agent ?? "")}</h5>
              <span className={c.itemSub}>{rowWords(r)}</span>
            </div>
          </li>
        ))}
      </ul>
      <p className={c.hint}>{copy.usage.hint}</p>
      <div className={c.buttons}>
        <button
          type="button"
          className={c.small}
          aria-expanded={byTask}
          aria-label={byTask ? common.closeThing(copy.usage.byTask) : common.openThing(copy.usage.byTask)}
          onClick={() => { setByTask((o) => !o); }}
        >
          {copy.usage.byTask}
        </button>
      </div>
      {byTask && tasks.data && (
        <ul className={c.list} aria-label={copy.usage.byTask}>
          {tasks.data.rows.map((r, i) => (
            <li key={r.task ?? String(i)} className={c.item}>
              <div className={c.itemText}>
                <h5 className={c.itemName}>{copy.usage.aTask}</h5>
                <span className={c.itemSub}>{rowWords(r)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Limits resets={byBot.data?.rate_limits ?? {}} />
    </>
  );
}

function Limits({ resets }: { resets: Readonly<Record<string, { resets_at: number }>> }) {
  const signedIn = useChatgpt().data?.signed_in === true;
  const windows = useChatgptLimits(signedIn).data?.rateLimits;
  const lines: string[] = [];
  for (const w of [windows?.primary, windows?.secondary]) if (w) lines.push(copy.usage.limit(serviceLabel("chatgpt"), limitLine(w)));
  for (const [service, r] of Object.entries(resets)) if (r.resets_at > 0) lines.push(copy.usage.limit(serviceLabel(service), copy.usage.resetsAt(when(r.resets_at))));
  if (lines.length === 0) return null;
  return (
    <>
      <h5 className={c.subhead}>{copy.usage.limits}</h5>
      <ul className={c.list} aria-label={copy.usage.limits}>
        {lines.map((l) => (
          <li key={l} className={c.line}>
            {l}
          </li>
        ))}
      </ul>
    </>
  );
}
