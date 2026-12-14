/**
 * Chief of staff (P02, Cindro's page only): one line (briefing, quiet hours, VIPs, open loops) in
 * this device's time format, and Open for the rest, one area at a time: Times, VIPs, Open loops,
 * Standing orders and Alerts. Every change says Core's answer: a held one waits for your OK and
 * is never shown as done; a reversible one gives Undo. A standing order runs on its own only
 * after you allow its exact words; editing one sends it back for a new OK.
 */
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import type { OpenLoop, ProactiveSettings, StandingOrder } from "../../../protocol/contractA/methods/howitworks";
import {
  briefingAt,
  clockWords,
  hereZone,
  ORDER_MAX,
  ORDER_MIN,
  type OrderEdit,
  type TimeKey,
  useChief,
  useLoopActions,
  useLoops,
  useOrder,
  useOrders,
  useRuleActions,
  useRules,
  useSaveChief,
  zoneOptions,
} from "../../../services/howitworks";
import { Segmented } from "../../../ui/Segmented";
import * as p from "../panel.css";
import { Choices } from "./Choices";
import * as s from "./howitworks.css";
import { escCloses, useFirstFocus, useFold } from "./fold";
import { HeldNote, Part, Refusal, RowMenu, Unfold } from "./Part";

const AREAS = ["times", "vips", "loops", "orders", "alerts"] as const;
type Area = (typeof AREAS)[number];

export function ChiefPart() {
  const settings = useChief(true);
  const loops = useLoops(true);
  const fold = useFold();
  if (!settings) return <Part title={copy.parts.chief} row="chief">{null}</Part>;
  return (
    <Part title={copy.parts.chief} row="chief">
      <p className={s.summary}>
        {copy.chief.summary(clockWords(briefingAt(settings)), clockWords(settings.quiet_start ?? ""), clockWords(settings.quiet_end ?? ""), settings.vips?.length ?? 0, loops?.length ?? 0)}
      </p>
      <div className={s.buttons}>
        <button id={fold.id} type="button" className={p.small} aria-expanded={fold.open} onClick={fold.toggle}>
          {fold.open ? copy.chief.close : copy.chief.open}
        </button>
      </div>
      {fold.open && <Areas settings={settings} loops={loops} onDone={fold.close} />}
    </Part>
  );
}

/** One area at a time, as tabs; each keeps what you typed while you look at another. */
function Areas({ settings, loops, onDone }: { settings: ProactiveSettings; loops: OpenLoop[] | undefined; onDone: () => void }) {
  const [area, setArea] = useState<Area>("times");
  const id = useId();
  const refs = useRef(new Map<Area, HTMLButtonElement>());
  // Opening moves the focus to the first area's tab.
  useEffect(() => { refs.current.get("times")?.focus(); }, []);
  const onKey = (e: KeyboardEvent) => {
    const i = AREAS.indexOf(area);
    const next =
      e.key === "ArrowRight" ? AREAS[(i + 1) % AREAS.length] : e.key === "ArrowLeft" ? AREAS[(i + AREAS.length - 1) % AREAS.length] : e.key === "Home" ? AREAS[0] : e.key === "End" ? AREAS[AREAS.length - 1] : undefined;
    if (!next) return;
    e.preventDefault();
    setArea(next);
    refs.current.get(next)?.focus();
  };
  const body: Record<Area, ReactNode> = {
    times: <Times settings={settings} />,
    vips: <Vips settings={settings} />,
    loops: <Loops loops={loops} />,
    orders: <Orders />,
    alerts: <Alerts settings={settings} />,
  };
  return (
    <Unfold>
      <div className={s.editor} onKeyDown={escCloses(onDone)}>
        <div role="tablist" aria-label={copy.chief.tabs} className={`${p.tabs} ${s.areaTabs}`} onKeyDown={onKey}>
          {AREAS.map((a) => (
            <button
              key={a}
              ref={(el) => { if (el) refs.current.set(a, el); else refs.current.delete(a); }}
              type="button"
              role="tab"
              id={`${id}-${a}`}
              aria-selected={area === a}
              aria-controls={`${id}-${a}-panel`}
              tabIndex={area === a ? 0 : -1}
              className={p.tab}
              onClick={() => { setArea(a); }}
            >
              {copy.chief.areas[a]}
            </button>
          ))}
        </div>
        {AREAS.map((a) => (
          <div key={a} role="tabpanel" id={`${id}-${a}-panel`} aria-labelledby={`${id}-${a}`} hidden={area !== a} className={s.editor}>
            {body[a]}
          </div>
        ))}
      </div>
    </Unfold>
  );
}

const TIME_DEFAULTS: Record<TimeKey, string> = { briefing_time: "", briefing_days: "daily", quiet_start: "", quiet_end: "", tz: "", break_quiet: "none" };

function Times({ settings }: { settings: ProactiveSettings }) {
  // What you typed is kept over Core's settings, so a change elsewhere never wipes it.
  const [edits, setEdits] = useState<Partial<Record<TimeKey, string>>>({});
  const chief = useSaveChief();
  const base = (k: TimeKey) => (k === "tz" ? settings.tz || hereZone() : ((settings as Record<string, unknown>)[k] as string | undefined) || TIME_DEFAULTS[k]);
  const val = (k: TimeKey) => edits[k] ?? base(k);
  const set = (k: TimeKey) => (v: string) => { setEdits((d) => ({ ...d, [k]: v })); };
  const dirty = (Object.keys(edits) as TimeKey[]).some((k) => edits[k] !== base(k));
  const zones = zoneOptions(val("tz"));
  const save = async () => {
    if (await chief.saveTimes(settings, edits)) setEdits({});
  };
  const time = (label: string, k: "briefing_time" | "quiet_start" | "quiet_end") => (
    <label className={s.label}>
      {label}
      <input className={p.field} type="time" value={val(k)} onChange={(e) => { set(k)(e.target.value); }} />
    </label>
  );
  return (
    <div className={s.editor}>
      <div className={s.pair}>
        {time(copy.chief.briefing, "briefing_time")}
        {time(copy.chief.quietFrom, "quiet_start")}
        {time(copy.chief.quietTo, "quiet_end")}
        <label className={s.label}>
          {copy.chief.tz}
          <select className={p.field} value={val("tz")} onChange={(e) => { set("tz")(e.target.value); }}>
            {zones.map((z) => (
              <option key={z.value} value={z.value}>
                {z.here ? copy.zoneHere(z.value) : z.value}
              </option>
            ))}
          </select>
        </label>
      </div>
      {settings.briefing_follow_quiet === true && edits.briefing_time === undefined && <p className={s.hint}>{copy.chief.followsQuiet}</p>}
      <div className={s.label}>
        <span className={s.caption}>{copy.chief.days}</span>
        <Segmented label={copy.chief.days} options={[{ id: "daily", label: copy.chief.daily }, { id: "weekdays", label: copy.chief.weekdays }]} value={val("briefing_days")} onChange={set("briefing_days")} />
      </div>
      <div className={s.label}>
        <span className={s.caption}>{copy.chief.breakQuiet}</span>
        <Segmented label={copy.chief.breakQuiet} options={(["none", "vips", "urgent"] as const).map((v) => ({ id: v, label: copy.chief.breakOptions[v] }))} value={val("break_quiet")} onChange={set("break_quiet")} />
      </div>
      <Refusal error={chief.error} />
      <HeldNote held={chief.held} onCancel={chief.cancelAsk} />
      {dirty && (
        <div className={s.buttons}>
          <button type="button" className={p.primary} disabled={chief.busy} onClick={() => { void save(); }}>
            {copy.chief.saveTimes}
          </button>
          <button type="button" className={p.small} onClick={() => { setEdits({}); }}>
            {copy.chief.cancel}
          </button>
        </div>
      )}
    </div>
  );
}

function Vips({ settings }: { settings: ProactiveSettings }) {
  const vips = settings.vips ?? [];
  const [next, setNext] = useState("");
  const chief = useSaveChief();
  const add = async () => {
    const v = next.trim().toLowerCase();
    if (!v || vips.includes(v)) return;
    if (await chief.setVips([...vips, v], vips)) setNext("");
  };
  return (
    <div className={s.editor}>
      {vips.length === 0 && <p className={s.hint}>{copy.chief.noVips}</p>}
      <div className={s.buttons}>
        {vips.map((v) => (
          <span key={v} className={s.vip}>
            {v}
            <button type="button" className={s.vipRemove} aria-label={copy.chief.removeVip(v)} disabled={chief.busy} onClick={() => { void chief.setVips(vips.filter((x) => x !== v), vips, v); }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </span>
        ))}
      </div>
      <div className={s.buttons}>
        <input className={p.field} aria-label={copy.chief.addVip} placeholder={copy.chief.addVip} value={next} onChange={(e) => { setNext(e.target.value); }} onKeyDown={(e) => { if (e.key === "Enter") void add(); }} />
        <button type="button" className={p.small} disabled={chief.busy || !next.trim()} onClick={() => { void add(); }}>
          {copy.chief.addVipButton}
        </button>
      </div>
      <Refusal error={chief.error} />
      <HeldNote held={chief.held} onCancel={chief.cancelAsk} />
    </div>
  );
}

function Loops({ loops }: { loops: OpenLoop[] | undefined }) {
  const [title, setTitle] = useState("");
  const [day, setDay] = useState("");
  const act = useLoopActions();
  const add = async () => {
    const t = title.trim();
    if (!t) return;
    if (await act.add(t, day)) {
      setTitle("");
      setDay("");
    }
  };
  return (
    <div className={s.editor}>
      <ul className={p.list} aria-label={copy.chief.loops}>
        {loops?.map((l) => (
          <li key={l.id} className={s.item}>
            <div className={s.itemText} data-part="text">
              <span className={s.itemName}>{l.title}</span>
              {l.due_at ? <span className={s.itemSub}>{copy.chief.dueOn(new Date(l.due_at).toLocaleDateString())}</span> : null}
            </div>
            <div className={s.itemEnd}>
              <button type="button" className={p.small} aria-label={copy.chief.done(l.title)} disabled={act.busy} onClick={() => { void act.close(l, "done"); }}>
                {copy.chief.doneShort}
              </button>
              <RowMenu name={l.title} label={copy.routines.more(l.title)} items={[{ label: copy.chief.dropItem, danger: true, run: () => { void act.close(l, "dropped"); } }]} />
            </div>
          </li>
        ))}
      </ul>
      {loops?.length === 0 && <p className={s.hint}>{copy.chief.noLoops}</p>}
      <div className={s.pair}>
        <input className={p.field} aria-label={copy.chief.newLoop} placeholder={copy.chief.newLoop} value={title} onChange={(e) => { setTitle(e.target.value); }} onKeyDown={(e) => { if (e.key === "Enter") void add(); }} />
        <label className={s.label}>
          {copy.chief.due}
          <input className={p.field} type="date" value={day} onChange={(e) => { setDay(e.target.value); }} />
        </label>
      </div>
      <div className={s.buttons}>
        <button type="button" className={p.small} disabled={act.busy || !title.trim()} onClick={() => { void add(); }}>
          {copy.chief.addLoop}
        </button>
      </div>
      <Refusal error={act.error} />
    </div>
  );
}

function Orders() {
  const orders = useOrders(true);
  const fold = useFold();
  const fresh = useOrder(undefined);
  return (
    <div className={s.editor}>
      <ul className={p.list} aria-label={copy.chief.orders}>
        {orders?.map((o) => <OrderRow key={o.id} order={o} />)}
      </ul>
      {orders?.length === 0 && <p className={s.hint}>{copy.chief.noOrders}</p>}
      <div className={s.buttons}>
        <button id={fold.id} type="button" className={p.small} aria-expanded={fold.open} onClick={fold.toggle}>
          {copy.chief.newOrder}
        </button>
      </div>
      {fold.open && <OrderForm put={fresh.put} error={fresh.error} busy={fresh.busy} onDone={fold.close} />}
    </div>
  );
}

/** The one line a standing order's state is said in. */
function OrderState({ order, again }: { order: StandingOrder; again: boolean }) {
  if (again) {
    return (
      <span className={s.stateLine} data-tone="needs">
        {copy.chief.again}
      </span>
    );
  }
  const every = copy.chief.everyWords(order.every_min);
  if (order.state === "active") return <span className={s.stateLine} data-tone="on">{copy.chief.on(every)}</span>;
  if (order.state === "paused") return <span className={s.stateLine}>{copy.chief.paused(every)}</span>;
  return (
    <span className={s.stateLine} data-tone="needs">
      {copy.chief.needsOk}
    </span>
  );
}

function OrderRow({ order }: { order: StandingOrder }) {
  const o = useOrder(order);
  const edit = useFold();
  const [again, setAgain] = useState(false);
  const t = order.title;
  const note = order.state !== "pending" && order.last_note && !/approv/i.test(order.last_note) ? order.last_note : "";
  const items = [
    ...(order.state === "active" ? [{ label: copy.chief.pause, run: () => { void o.pause(); } }] : []),
    { label: copy.chief.edit, run: edit.show },
    { label: copy.chief.remove, danger: true, run: () => { void o.remove(); } },
  ];
  const allow = () => {
    setAgain(false);
    void o.allow();
  };
  return (
    <li className={s.item}>
      <div className={s.itemText} data-part="text">
        <span className={s.itemName}>{t}</span>
        <span className={s.itemSub}>{order.instructions}</span>
        {order.repo && <span className={s.itemSub}>{order.repo}</span>}
        {!o.held && <OrderState order={order} again={again} />}
        {note && <span className={s.itemSub}>{note}</span>}
      </div>
      <div className={s.itemEnd}>
        {order.state === "pending" && !o.held && (
          <button type="button" className={p.small} aria-label={copy.chief.allow(t)} disabled={o.busy} onClick={allow}>
            {copy.chief.allowShort}
          </button>
        )}
        {order.state === "active" && (
          <button type="button" className={p.small} aria-label={copy.chief.runNow(t)} disabled={o.busy} onClick={() => { void o.runNow(); }}>
            {copy.chief.runShort}
          </button>
        )}
        {order.state === "paused" && (
          <button type="button" className={p.small} aria-label={copy.chief.resumeOne(t)} disabled={o.busy} onClick={() => { void o.resume(); }}>
            {copy.chief.resume}
          </button>
        )}
        <RowMenu name={t} label={copy.routines.more(t)} items={items} openerId={edit.id} />
      </div>
      <div className={s.itemWide}>
        <HeldNote held={o.held} onCancel={o.cancelAsk} />
      </div>
      {edit.open ? (
        <div className={s.itemWide}>
          <OrderForm
            order={order}
            put={o.put}
            error={o.error}
            busy={o.busy}
            onDone={(saved) => {
              edit.close();
              if (saved && order.state !== "pending") setAgain(true);
            }}
          />
        </div>
      ) : (
        o.error && (
          <div className={s.itemWide}>
            <Refusal error={o.error} />
          </div>
        )
      )}
    </li>
  );
}

const KINDS = ["prompt", "ready_issue"] as const;

function OrderForm({ order, put, error, busy, onDone }: { order?: StandingOrder; put: (edit: OrderEdit) => Promise<boolean>; error: string | undefined; busy: boolean; onDone: (saved?: boolean) => void }) {
  const [title, setTitle] = useState(order?.title ?? "");
  const [kind, setKind] = useState<(typeof KINDS)[number]>(order?.kind === "ready_issue" ? "ready_issue" : "prompt");
  const [repo, setRepo] = useState(order?.repo ?? "");
  const [what, setWhat] = useState(order?.instructions ?? "");
  const [every, setEvery] = useState(String(order?.every_min ?? 60));
  const [tooOften, setTooOften] = useState(false);
  const first = useFirstFocus<HTMLInputElement>();
  const save = async () => {
    const minutes = Number(every);
    if (!Number.isFinite(minutes) || minutes < ORDER_MIN || minutes > ORDER_MAX) {
      setTooOften(true);
      return;
    }
    setTooOften(false);
    const edit: OrderEdit = { title: title.trim(), kind, ...(kind === "ready_issue" ? { repo: repo.trim() } : {}), instructions: what.trim(), every_min: minutes };
    if (await put(edit)) onDone(true);
  };
  return (
    <Unfold>
      <fieldset className={s.editor} aria-label={order ? copy.chief.editor(order.title) : copy.chief.newOrder} onKeyDown={escCloses(() => { onDone(); })}>
        <label className={s.label}>
          {copy.chief.title}
          <input ref={first} className={p.field} value={title} maxLength={80} onChange={(e) => { setTitle(e.target.value); }} />
        </label>
        <div className={s.label}>
          <span className={s.caption}>{copy.chief.kind}</span>
          <Choices label={copy.chief.kind} options={KINDS.map((k) => ({ id: k, label: copy.chief.kinds[k] }))} value={kind} onChange={setKind} />
        </div>
        {kind === "ready_issue" && (
          <label className={s.label}>
            {copy.chief.repo}
            <input className={p.field} value={repo} placeholder={copy.chief.repoHint} onChange={(e) => { setRepo(e.target.value); }} />
          </label>
        )}
        <label className={s.label}>
          {copy.chief.what}
          <textarea className={p.area} rows={3} value={what} onChange={(e) => { setWhat(e.target.value); }} />
        </label>
        <label className={s.label}>
          {copy.chief.every}
          <input className={p.field} type="number" min={ORDER_MIN} max={ORDER_MAX} value={every} onChange={(e) => { setEvery(e.target.value); }} />
        </label>
        {tooOften && (
          <p className={s.error} role="alert">
            {copy.chief.tooOften}
          </p>
        )}
        <Refusal error={error} />
        <div className={s.buttons}>
          <button type="button" className={p.primary} disabled={busy || !title.trim() || !what.trim()} onClick={() => { void save(); }}>
            {order ? copy.chief.saveOrder : copy.chief.make}
          </button>
          <button type="button" className={p.small} onClick={() => { onDone(); }}>
            {copy.chief.cancel}
          </button>
        </div>
      </fieldset>
    </Unfold>
  );
}

const FIELDS = ["sender", "domain", "subject", "repo", "kind"] as const;
const RULE_LEVELS = ["alert", "brief", "drop"] as const;
const ruleWords = (r: { field: string; pattern: string; level: string }) =>
  copy.chief.ruleWords(copy.chief.ruleFields[r.field] ?? copy.chief.ruleFields.subject ?? "", r.pattern, copy.chief.ruleLevels[r.level] ?? copy.chief.ruleLevels.brief ?? "");

/** How loud each area may be, and the sorting rules. */
function Alerts({ settings }: { settings: ProactiveSettings }) {
  const chief = useSaveChief();
  const rules = useRules(true);
  const act = useRuleActions();
  const [field, setField] = useState<string>("sender");
  const [pattern, setPattern] = useState("");
  const [level, setLevel] = useState<string>("alert");
  const levels = settings.alert_levels ?? {};
  const add = async () => {
    const pat = pattern.trim();
    if (!pat) return;
    if (await act.add(field, pat, level)) setPattern("");
  };
  return (
    <div className={s.editor}>
      <h4 className={s.subhead}>{copy.chief.alertAreas}</h4>
      <div className={s.pair}>
        {Object.keys(copy.chief.areaNames).map((area) => (
          <label key={area} className={s.label}>
            {copy.chief.areaNames[area]}
            <select className={p.field} value={levels[area] ?? "important"} disabled={chief.busy} onChange={(e) => { void chief.setAlert(area, e.target.value, levels[area] ?? "important"); }}>
              {Object.entries(copy.chief.levels).map(([v, words]) => (
                <option key={v} value={v}>
                  {words}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <Refusal error={chief.error} />
      <HeldNote held={chief.held} onCancel={chief.cancelAsk} />
      <h4 className={s.subhead}>{copy.chief.rules}</h4>
      <ul className={p.list} aria-label={copy.chief.rules}>
        {rules?.map((r) => (
          <li key={r.id} className={s.item}>
            <span className={s.itemText} data-part="text">
              {ruleWords(r)}
            </span>
            <button type="button" className={s.vipRemove} aria-label={copy.chief.removeRule(ruleWords(r))} disabled={act.busy} onClick={() => { void act.remove(r); }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
      {rules?.length === 0 && <p className={s.hint}>{copy.chief.noRules}</p>}
      <div className={s.pair}>
        <label className={s.label}>
          {copy.chief.ruleWhen}
          <select className={p.field} value={field} onChange={(e) => { setField(e.target.value); }}>
            {FIELDS.map((f) => (
              <option key={f} value={f}>
                {copy.chief.ruleFields[f]}
              </option>
            ))}
          </select>
        </label>
        <label className={s.label}>
          {copy.chief.ruleHas}
          <input className={p.field} value={pattern} onChange={(e) => { setPattern(e.target.value); }} />
        </label>
        <label className={s.label}>
          {copy.chief.ruleThen}
          <select className={p.field} value={level} onChange={(e) => { setLevel(e.target.value); }}>
            {RULE_LEVELS.map((l) => (
              <option key={l} value={l}>
                {copy.chief.ruleLevels[l]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className={s.buttons}>
        <button type="button" className={p.small} disabled={act.busy || !pattern.trim()} onClick={() => { void add(); }}>
          {copy.chief.addRule}
        </button>
      </div>
      <Refusal error={act.error} />
    </div>
  );
}
