/**
 * Chief of staff (P02, Cindro's page only): one line (briefing, quiet hours, VIPs, open loops),
 * and Open for the rest. Times save only what changed, with Undo. A standing order runs on its own
 * only after you allow its exact words; editing one sends it back for a new OK.
 */
import { useState } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import type { OpenLoop, ProactiveSettings, StandingOrder } from "../../../protocol/contractA/methods/howitworks";
import { changed, isHeld, timeZones, useCaller, useChief, useLoops, useOrders, useRefetchChief, useRules, useUndoToast } from "../../../services/howitworks";
import { Segmented } from "../../../ui/Segmented";
import * as p from "../panel.css";
import * as s from "./howitworks.css";
import { Part } from "./Part";

export function ChiefPart() {
  const settings = useChief(true);
  const loops = useLoops(true);
  const [open, setOpen] = useState(false);
  const label = open ? copy.chief.close : copy.chief.open;
  return (
    <Part
      title={copy.parts.chief}
      action={
        <button type="button" className={p.small} aria-expanded={open} onClick={() => { setOpen((o) => !o); }}>
          {label}
        </button>
      }
    >
      {settings && (
        <p className={s.summary}>{copy.chief.summary(settings.briefing_time ?? "", settings.quiet_start ?? "", settings.quiet_end ?? "", settings.vips?.length ?? 0, loops?.length ?? 0)}</p>
      )}
      {open && settings && (
        <>
          <Times key={JSON.stringify(settings)} settings={settings} />
          <Vips settings={settings} />
          <Loops loops={loops} />
          <Orders />
          <Alerts settings={settings} />
        </>
      )}
    </Part>
  );
}

type TimeKeys = Pick<ProactiveSettings, "briefing_time" | "briefing_days" | "quiet_start" | "quiet_end" | "tz" | "break_quiet">;
const pick = (x: ProactiveSettings): Required<{ [K in keyof TimeKeys]: string }> => ({
  briefing_time: x.briefing_time ?? "",
  briefing_days: x.briefing_days ?? "daily",
  quiet_start: x.quiet_start ?? "",
  quiet_end: x.quiet_end ?? "",
  tz: x.tz ?? "",
  break_quiet: x.break_quiet ?? "none",
});

function Times({ settings }: { settings: ProactiveSettings }) {
  const before = pick(settings);
  const [draft, setDraft] = useState(before);
  const call = useCaller();
  const refetch = useRefetchChief();
  const undoToast = useUndoToast();
  const zones = timeZones();
  const set = (k: keyof typeof draft) => (v: string) => { setDraft((d) => ({ ...d, [k]: v })); };
  const { patch, undo } = changed(before, draft);
  const save = async () => {
    const r = await call.run("proactive.set", patch, { reason: copy.chief.reason });
    if (!r) return;
    refetch("settings");
    if (isHeld(r)) return;
    undoToast(copy.saved, { method: "proactive.set", params: undo, opts: { reason: copy.chief.reason } }, () => { refetch("settings"); });
  };
  const time = (label: string, k: "briefing_time" | "quiet_start" | "quiet_end") => (
    <label className={s.label}>
      {label}
      <input className={p.field} type="time" value={draft[k]} onChange={(e) => { set(k)(e.target.value); }} />
    </label>
  );
  return (
    <fieldset className={s.editor} aria-label={copy.chief.times}>
      <h4 className={s.subhead}>{copy.chief.times}</h4>
      <div className={s.pair}>
        {time(copy.chief.briefing, "briefing_time")}
        {time(copy.chief.quietFrom, "quiet_start")}
        {time(copy.chief.quietTo, "quiet_end")}
        <label className={s.label}>
          {copy.chief.tz}
          <select className={p.field} value={draft.tz} onChange={(e) => { set("tz")(e.target.value); }}>
            {!zones.all.includes(draft.tz) && <option value={draft.tz}>{draft.tz || zones.here}</option>}
            {zones.all.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Segmented label={copy.chief.days} options={[{ id: "daily", label: copy.chief.daily }, { id: "weekdays", label: copy.chief.weekdays }]} value={draft.briefing_days} onChange={set("briefing_days")} />
      <Segmented
        label={copy.chief.breakQuiet}
        options={(["none", "vips", "urgent"] as const).map((id) => ({ id, label: copy.chief.breakOptions[id] }))}
        value={draft.break_quiet}
        onChange={set("break_quiet")}
      />
      {call.error && <p className={s.error} role="alert">{call.error}</p>}
      {call.held && <p className={s.note} role="status">{copy.waiting}</p>}
      <div className={s.buttons}>
        <button type="button" className={p.primary} disabled={call.busy || Object.keys(patch).length === 0} onClick={() => { void save(); }}>
          {copy.chief.saveTimes}
        </button>
      </div>
    </fieldset>
  );
}

function Vips({ settings }: { settings: ProactiveSettings }) {
  const vips = settings.vips ?? [];
  const [next, setNext] = useState("");
  const call = useCaller();
  const refetch = useRefetchChief();
  const save = async (list: string[]) => {
    const r = await call.run("proactive.set", { vips: list }, { reason: copy.chief.reason });
    if (r) refetch("settings");
    return r;
  };
  const add = async () => {
    const v = next.trim().toLowerCase();
    if (!v || vips.includes(v)) return;
    if (await save([...vips, v])) setNext("");
  };
  return (
    <div className={s.editor}>
      <h4 className={s.subhead}>{copy.chief.vips}</h4>
      <div className={s.buttons}>
        {vips.map((v) => (
          <span key={v} className={s.vip}>
            {v}
            <button type="button" className={p.small} aria-label={copy.chief.removeVip(v)} onClick={() => { void save(vips.filter((x) => x !== v)); }}>
              ×
            </button>
          </span>
        ))}
      </div>
      <div className={s.buttons}>
        <input className={p.field} aria-label={copy.chief.addVip} placeholder={copy.chief.addVip} value={next} onChange={(e) => { setNext(e.target.value); }} onKeyDown={(e) => { if (e.key === "Enter") void add(); }} />
        <button type="button" className={p.small} disabled={call.busy || !next.trim()} onClick={() => { void add(); }}>
          {copy.chief.addVipButton}
        </button>
      </div>
      {call.error && <p className={s.error} role="alert">{call.error}</p>}
    </div>
  );
}

function Loops({ loops }: { loops: OpenLoop[] | undefined }) {
  const [title, setTitle] = useState("");
  const call = useCaller();
  const refetch = useRefetchChief();
  const add = async () => {
    const t = title.trim();
    if (!t) return;
    const r = await call.run("proactive.loops.add", { title: t });
    if (!r) return;
    setTitle("");
    refetch("loops");
  };
  const close = async (id: number, state: "done" | "dropped") => {
    if (await call.run("proactive.loops.close", { id, state })) refetch("loops");
  };
  return (
    <div className={s.editor}>
      <h4 className={s.subhead}>{copy.chief.loops}</h4>
      <ul className={p.list} aria-label={copy.chief.loops}>
        {loops?.map((l) => (
          <li key={l.id} className={s.item}>
            <span className={s.itemText}>{l.title}</span>
            <div className={s.buttons}>
              <button type="button" className={p.small} aria-label={copy.chief.done(l.title)} onClick={() => { void close(l.id, "done"); }}>
                ✓
              </button>
              <button type="button" className={p.small} aria-label={copy.chief.drop(l.title)} onClick={() => { void close(l.id, "dropped"); }}>
                ×
              </button>
            </div>
          </li>
        ))}
      </ul>
      {loops?.length === 0 && <p className={s.hint}>{copy.chief.noLoops}</p>}
      <div className={s.buttons}>
        <input className={p.field} aria-label={copy.chief.newLoop} placeholder={copy.chief.newLoop} value={title} onChange={(e) => { setTitle(e.target.value); }} onKeyDown={(e) => { if (e.key === "Enter") void add(); }} />
        <button type="button" className={p.small} disabled={call.busy || !title.trim()} onClick={() => { void add(); }}>
          {copy.chief.addLoop}
        </button>
      </div>
      {call.error && <p className={s.error} role="alert">{call.error}</p>}
    </div>
  );
}

function Orders() {
  const orders = useOrders(true);
  const [adding, setAdding] = useState(false);
  return (
    <div className={s.editor}>
      <h4 className={s.subhead}>{copy.chief.orders}</h4>
      <ul className={p.list} aria-label={copy.chief.orders}>
        {orders?.map((o) => <OrderRow key={o.id} order={o} />)}
      </ul>
      {orders?.length === 0 && <p className={s.hint}>{copy.chief.noOrders}</p>}
      {adding ? (
        <OrderForm onDone={() => { setAdding(false); }} />
      ) : (
        <div className={s.buttons}>
          <button type="button" className={p.small} aria-expanded={false} onClick={() => { setAdding(true); }}>
            {copy.chief.newOrder}
          </button>
        </div>
      )}
    </div>
  );
}

function OrderRow({ order }: { order: StandingOrder }) {
  const call = useCaller();
  const refetch = useRefetchChief();
  const undoToast = useUndoToast();
  const [editing, setEditing] = useState(false);
  const [asked, setAsked] = useState(false);
  const [again, setAgain] = useState(false);
  const t = order.title;
  const act = async (fn: () => Promise<unknown>) => {
    if (await fn()) refetch("orders");
  };
  const allow = async () => {
    setAgain(false);
    const r = await call.run("proactive.orders.approve", { id: order.id }, { reason: copy.chief.reason });
    if (!r) return;
    setAsked(isHeld(r));
    refetch("orders");
  };
  const remove = async () => {
    const r = await call.run("proactive.orders.remove", { id: order.id }, { reason: copy.chief.reason });
    if (!r) return;
    refetch("orders");
    const back = { title: order.title, kind: order.kind, instructions: order.instructions, every_min: order.every_min, ...(order.repo ? { repo: order.repo } : {}) };
    undoToast(copy.chief.removed(t), { method: "proactive.orders.put", params: back, opts: { reason: copy.chief.reason } }, () => { refetch("orders"); });
  };
  const waiting = asked && order.state === "pending";
  return (
    <li className={s.item}>
      <div className={s.itemText}>
        <span>{t}</span>
        <span className={s.itemSub}>
          {copy.chief.everyWords(order.every_min)} · {copy.chief.states[order.state] ?? order.state}
        </span>
        {waiting && <span className={s.note} role="status">{copy.waiting}</span>}
        {again && <span className={s.note} role="status">{copy.chief.again}</span>}
        {order.last_note && <span className={s.itemSub}>{order.last_note}</span>}
      </div>
      <div className={s.buttons}>
        {order.state === "pending" && !waiting && (
          <button type="button" className={p.primary} aria-label={copy.chief.allow(t)} onClick={() => { void allow(); }}>
            {copy.chief.allowShort}
          </button>
        )}
        {order.state === "active" && (
          <button type="button" className={p.small} aria-label={copy.chief.pause(t)} onClick={() => { void act(() => call.run("proactive.orders.pause", { id: order.id })); }}>
            ‖
          </button>
        )}
        {order.state === "active" && (
          <button type="button" className={p.small} aria-label={copy.chief.runNow(t)} onClick={() => { void call.run("proactive.orders.run_now", { id: order.id }, { reason: copy.chief.reason }); }}>
            {copy.chief.runShort}
          </button>
        )}
        {order.state === "paused" && (
          <button type="button" className={p.small} aria-label={copy.chief.resume(t)} onClick={() => { void act(() => call.run("proactive.orders.resume", { id: order.id }, { reason: copy.chief.reason })); }}>
            ▶
          </button>
        )}
        <button type="button" className={p.small} aria-label={copy.chief.edit(t)} aria-expanded={editing} onClick={() => { setEditing((e) => !e); }}>
          {copy.routines.edit}
        </button>
        <button type="button" className={p.small} aria-label={copy.chief.remove(t)} onClick={() => { void remove(); }}>
          ×
        </button>
      </div>
      {editing && (
        <div className={s.itemWide}>
          <OrderForm
            order={order}
            onDone={(r) => {
              setEditing(false);
              if (r && order.state === "active") setAgain(true);
            }}
          />
        </div>
      )}
      {call.error && <p className={`${s.error} ${s.itemWide}`} role="alert">{call.error}</p>}
    </li>
  );
}

function OrderForm({ order, onDone }: { order?: StandingOrder; onDone: (saved?: StandingOrder) => void }) {
  const [title, setTitle] = useState(order?.title ?? "");
  const [kind, setKind] = useState<"prompt" | "ready_issue">(order?.kind === "ready_issue" ? "ready_issue" : "prompt");
  const [repo, setRepo] = useState(order?.repo ?? "");
  const [what, setWhat] = useState(order?.instructions ?? "");
  const [every, setEvery] = useState(order?.every_min ?? 60);
  const call = useCaller();
  const refetch = useRefetchChief();
  const save = async () => {
    const body = { title: title.trim(), kind, ...(kind === "ready_issue" ? { repo: repo.trim() } : {}), instructions: what.trim(), every_min: every };
    const r = await call.run("proactive.orders.put", order ? { id: order.id, ...body } : body, { reason: copy.chief.reason });
    if (!r) return;
    refetch("orders");
    onDone(r);
  };
  const label = order ? copy.chief.edit(order.title) : copy.chief.newOrder;
  return (
    <fieldset className={s.editor} aria-label={label}>
      <label className={s.label}>
        {copy.chief.title}
        <input className={p.field} value={title} maxLength={80} onChange={(e) => { setTitle(e.target.value); }} />
      </label>
      <Segmented label={copy.chief.kind} options={(["prompt", "ready_issue"] as const).map((id) => ({ id, label: copy.chief.kinds[id] }))} value={kind} onChange={setKind} />
      {kind === "ready_issue" && (
        <label className={s.label}>
          {copy.chief.repo}
          <input className={p.field} value={repo} placeholder="owner/name" onChange={(e) => { setRepo(e.target.value); }} />
        </label>
      )}
      <label className={s.label}>
        {copy.chief.what}
        <textarea className={p.area} rows={3} value={what} onChange={(e) => { setWhat(e.target.value); }} />
      </label>
      <label className={s.label}>
        {copy.chief.every}
        <input className={p.field} type="number" min={15} max={10080} value={every} onChange={(e) => { setEvery(Number(e.target.value)); }} />
      </label>
      {call.error && <p className={s.error} role="alert">{call.error}</p>}
      <div className={s.buttons}>
        <button type="button" className={p.primary} disabled={call.busy || !title.trim() || !what.trim()} onClick={() => { void save(); }}>
          {order ? copy.chief.saveOrder : copy.chief.make}
        </button>
        <button type="button" className={p.small} onClick={() => { onDone(); }}>
          {copy.chief.cancel}
        </button>
      </div>
    </fieldset>
  );
}

/** Under More: how loud each area may be, and the sorting rules. */
function Alerts({ settings }: { settings: ProactiveSettings }) {
  const [open, setOpen] = useState(false);
  const rules = useRules(open);
  const call = useCaller();
  const refetch = useRefetchChief();
  const levels = settings.alert_levels ?? {};
  const setLevel = async (area: string, level: string) => {
    if (await call.run("proactive.set", { alert_levels: { ...levels, [area]: level } }, { reason: copy.chief.reason })) refetch("settings");
  };
  return (
    <div className={s.editor}>
      <div className={s.buttons}>
        <button type="button" className={p.small} aria-expanded={open} onClick={() => { setOpen((o) => !o); }}>
          {copy.chief.alerts}
        </button>
      </div>
      {open && (
        <>
          <div className={s.pair}>
            {Object.keys(copy.chief.areas).map((area) => (
              <label key={area} className={s.label}>
                {copy.chief.areas[area]}
                <select className={p.field} value={levels[area] ?? "important"} onChange={(e) => { void setLevel(area, e.target.value); }}>
                  {Object.entries(copy.chief.levels).map(([id, words]) => (
                    <option key={id} value={id}>
                      {words}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <ul className={p.list}>
            {rules?.map((r) => (
              <li key={r.id} className={s.item}>
                <span className={s.itemText}>
                  {r.field}: {r.pattern} → {r.level}
                </span>
                <button type="button" className={p.small} aria-label={copy.chief.remove(r.pattern)} onClick={() => { void call.run("proactive.rules.remove", { id: r.id }, { reason: copy.chief.reason }).then(() => { refetch("rules"); }); }}>
                  ×
                </button>
              </li>
            ))}
          </ul>
          {call.error && <p className={s.error} role="alert">{call.error}</p>}
        </>
      )}
    </div>
  );
}
