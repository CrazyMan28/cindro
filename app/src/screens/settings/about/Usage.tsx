/**
 * Usage & limits (P07): tokens and turns per bot for the last 24 hours or 7 days, read again every
 * 30 s while open (Core sends no usage event); measured vs estimated only when some were
 * estimated; by task on request, each task by its title (chats as Chats); and each service's
 * limits. A bot Core no longer has, or a service it names by key, never shows as an id.
 */
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { about as copy, connected as common } from "../../../copy/strings";
import type { UsageRow } from "../../../protocol/contractA/methods/vault";
import { qk } from "../../../query/keys";
import { count, DAY_HOURS, serviceLabel, useUsage, WEEK_HOURS } from "../../../services/about";
import { useAllBots } from "../../../services/bots";
import { useCoreQuery } from "../../../services/coreQuery";
import { when } from "../../../services/safety";
import { limitLine, useChatgpt, useChatgptLimits } from "../../../services/vault";
import { Segmented } from "../../../ui/Segmented";
import * as c from "../connected/connected.css";
import { Fold } from "../safety/parts";
import * as v from "../vault/vault.css";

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
  let line: string | undefined;
  if (today.data) line = copy.usage.today(count(total(today.data.rows)));
  else if (today.isError) line = copy.cantRead(copy.usage.what);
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
  // Mounted only while the section is open, so it reads again only then.
  const byBot = useUsage("agent", hours, true, true);
  // Opening reads it fresh: the line's read may be minutes old.
  const { refetch } = byBot;
  useEffect(() => { void refetch(); }, [refetch]);
  const nameOf = (id: string) => (id ? (bots.find((b) => b.id === id)?.name ?? copy.usage.aRemovedBot) : copy.usage.other);
  const rows = byBot.data?.rows ?? [];
  return (
    <div className={v.scope}>
      <Segmented<Span>
        label={copy.usage.when}
        options={[{ id: "day", label: copy.usage.day }, { id: "week", label: copy.usage.week }]}
        value={span}
        onChange={setSpan}
      />
      {byBot.isError && <p className={c.error}>{copy.cantRead(copy.usage.what)}</p>}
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
          <ChevronDown className={v.chevron} aria-hidden="true" />
        </button>
      </div>
      {byTask && <ByTask hours={hours} />}
      <Limits resets={byBot.data?.rate_limits ?? {}} />
    </div>
  );
}

/** Core's usage rows carry only a task's id: its title comes from the task list. */
function ByTask({ hours }: { hours: number }) {
  const tasks = useUsage("task", hours, true, true);
  const list = useCoreQuery(qk.tasks(), (l) => l.call("task.list", { limit: 200 }));
  const titleOf = (id: string) => {
    if (!id) return copy.usage.chats;
    const t = list.data?.tasks.find((x) => x.id === id);
    return t?.title || copy.usage.aTask;
  };
  if (!tasks.data) return tasks.isError ? <p className={c.error}>{copy.cantRead(copy.usage.what)}</p> : null;
  return (
    <ul className={c.list} aria-label={copy.usage.byTask}>
      {tasks.data.rows.map((r, i) => (
        <li key={r.task ?? String(i)} className={c.item}>
          <div className={c.itemText}>
            <h5 className={c.itemName}>{titleOf(r.task ?? "")}</h5>
            <span className={c.itemSub}>{rowWords(r)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Limits({ resets }: { resets: Readonly<Record<string, { resets_at: number }>> }) {
  const signedIn = useChatgpt().data?.signed_in === true;
  const windows = useChatgptLimits(signedIn).data?.rateLimits;
  const lines: { key: string; words: string; used?: number }[] = [];
  for (const [i, w] of [windows?.primary, windows?.secondary].entries()) if (w) lines.push({ key: `chatgpt-${String(i)}`, words: copy.usage.limit(serviceLabel("chatgpt"), limitLine(w)), used: w.usedPercent });
  for (const [service, r] of Object.entries(resets)) if (r.resets_at > 0) lines.push({ key: service, words: copy.usage.limit(serviceLabel(service), copy.usage.resetsAt(when(r.resets_at))) });
  if (lines.length === 0) return null;
  return (
    <>
      <h5 className={c.subhead}>{copy.usage.limits}</h5>
      <ul className={c.list} aria-label={copy.usage.limits}>
        {lines.map((l) => (
          <li key={l.key} className={c.itemText}>
            <span className={c.line}>{l.words}</span>
            {l.used !== undefined && (
              <span className={v.meter} aria-hidden="true">
                <span className={v.meterFill} style={{ width: `${String(Math.min(100, Math.max(0, l.used)))}%` }} />
              </span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
