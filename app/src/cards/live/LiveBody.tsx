/**
 * A live card's body (L03): Core's widget DSL drawn as the app's own elements. No markup from the
 * spec reaches the page: text is text, svg is rebuilt from an allow-list, charts and drawings are
 * SVG we draw, links are https only and pictures small inline PNGs. Local state is the card's own
 * and starts over when the spec changes; bound keys read Core's readings and nothing else.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { createContext, createElement, type ReactNode, use, useId, useMemo, useState } from "react";
import { cards } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { Markdown } from "../../ui/Markdown";
import { type ActionResult, type Nav, runAction } from "./actions";
import { canvasShapes, chartModel, CHART_KINDS, type ChartKind, linePath, shapesBox, slicePath } from "./chart";
import { display, evaluate, read, readsKey, type State, truthy, type Val } from "./expr";
import * as s from "./live.css";
import { type LiveSpec, type LNode, requiredControls } from "./spec";
import { safeSvg, type SvgEl } from "./svg";
import { anim, animTarget, headingTag, markColor, type Option, options, radius, safeHref, safePng, SERIES, space, textSize } from "./view";

const copy = cards.live;

interface Live {
  state: State;
  bound: ReadonlySet<string>;
  setKey: (key: string, v: Val) => void;
  act: (action: unknown) => ActionResult;
}
const LiveCtx = createContext<Live | null>(null);
const NavCtx = createContext<((nav: Nav) => void) | null>(null);

function useLive(): Live {
  const c = use(LiveCtx);
  if (!c) throw new Error("LiveBody context missing");
  return c;
}

const specKeys = new WeakMap<LiveSpec, string>();
let specCount = 0;
const keyOf = (spec: LiveSpec): string => {
  let k = specKeys.get(spec);
  if (!k) {
    specCount += 1;
    k = `spec-${String(specCount)}`;
    specKeys.set(spec, k);
  }
  return k;
};

export function LiveBody({ spec, values, label }: { spec: LiveSpec; values: Readonly<Record<string, unknown>>; label: string }) {
  return <Body key={keyOf(spec)} spec={spec} values={values} label={label} />;
}

const reading = (v: unknown): Val => {
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (Array.isArray(v) && v.every((n) => typeof n === "number")) return v;
  return null;
};

function Body({ spec, values, label }: { spec: LiveSpec; values: Readonly<Record<string, unknown>>; label: string }) {
  const [local, setLocal] = useState<State>(() => spec.state);
  const [missing, setMissing] = useState<string | undefined>(undefined);
  const bound = useMemo(() => new Set(Object.keys(spec.bindings)), [spec]);
  const required = useMemo(() => requiredControls(spec.root), [spec]);
  const state = useMemo(() => {
    const out: Record<string, Val> = { ...local };
    for (const k of bound) out[k] = Object.hasOwn(values, k) ? reading(values[k]) : null;
    return out;
  }, [local, values, bound]);
  const live = useMemo<Live>(() => ({
    state,
    bound,
    setKey: (key, v) => {
      if (bound.has(key) || !Object.hasOwn(local, key)) return;
      setLocal((cur) => ({ ...cur, [key]: v }));
    },
    act: (action) => {
      const r = runAction(action, { state, bindings: spec.bindings, required });
      setMissing(r.missing);
      if (r.state !== state) {
        const next: Record<string, Val> = {};
        for (const k of Object.keys(local)) next[k] = read(r.state, k);
        setLocal(next);
      }
      return r;
    },
  }), [state, bound, local, spec.bindings, required]);
  return (
    <LiveCtx value={live}>
      <div role="group" aria-label={label} className={s.body}>
        <Node node={spec.root} />
        {missing !== undefined && <p role="alert" className={s.alert}>{copy.fillIn(missing)}</p>}
      </div>
    </LiveCtx>
  );
}

/** Whether an expression waits on a live reading that hasn't come yet. */
function waits(live: Live, e: unknown): boolean {
  return readsKey(e, live.bound) && evaluate(e, live.state) === null;
}

function Waiting() {
  return <span className={s.waiting}>{copy.waiting}</span>;
}

function Node({ node }: { node: LNode }) {
  const live = useLive();
  const reducedMotion = useReducedMotion();
  if (Object.hasOwn(node.props, "visibleWhen") && !truthy(evaluate(node.props.visibleWhen, live.state))) return null;
  const inner = <Component node={node} />;
  const a = anim(node.props.anim);
  if (!a || reducedMotion) return inner;
  return (
    <m.div animate={animTarget(a)} transition={{ duration: a.duration, repeat: a.loop ? Infinity : 0, ease: a.type === "spin" ? "linear" : "easeInOut" }}>
      {inner}
    </m.div>
  );
}

function Children({ node }: { node: LNode }) {
  return <>{node.children.map((c, i) => <Node key={`${String(i)}-${c.type}`} node={c} />)}</>;
}

const layoutStyle = (p: Record<string, unknown>) => {
  const gap = space(p.gap);
  const pad = space(p.pad);
  const r = radius(p.radius);
  return { ...(gap ? { gap } : {}), ...(pad ? { padding: pad } : {}), ...(r ? { borderRadius: r } : {}) };
};

const alignOf = (v: unknown): string => (v === "left" || v === "center" || v === "right" ? s.align[v] : "");
const cls = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(" ");

function Component({ node }: { node: LNode }) {
  const live = useLive();
  const p = node.props;
  const grow = p.grow === true || p.fill === true ? s.grow : undefined;
  switch (node.type) {
    case "column":
      return <div className={cls(s.column, grow, alignOf(p.align))} style={layoutStyle(p)}><Children node={node} /></div>;
    case "row":
      return <div className={cls(s.row, grow, alignOf(p.align))} style={layoutStyle(p)}><Children node={node} /></div>;
    case "grid": {
      const cols = typeof p.cols === "number" && p.cols >= 1 && p.cols <= 6 ? Math.trunc(p.cols) : 2;
      return <div className={cls(s.grid, grow)} style={{ ...layoutStyle(p), gridTemplateColumns: `repeat(${String(cols)}, minmax(0, 1fr))` }}><Children node={node} /></div>;
    }
    case "card":
    case "section":
    case "form": {
      const title = textOf(live, p.title);
      const Tag = node.type === "form" ? "form" : "div";
      return createElement(
        Tag,
        { className: cls(node.type === "card" ? s.box : s.section, grow, alignOf(p.align)), style: layoutStyle(p), ...(node.type === "form" ? { onSubmit: (e: { preventDefault: () => void }) => { e.preventDefault(); } } : {}) },
        title ? createElement(node.type === "card" ? "h3" : "h4", { className: s.h[node.type === "card" ? 2 : 3] }, title) : null,
        <Children node={node} />,
      );
    }
    case "text":
      return <TextNode node={node} />;
    case "heading": {
      const t = textOf(live, p.text);
      if (waits(live, p.text)) return <Waiting />;
      const tag = headingTag(p.level);
      return createElement(tag, { className: s.h[tag === "h3" ? 1 : tag === "h4" ? 2 : 3] }, t);
    }
    case "markdown":
      return typeof p.text === "string" && !p.text.includes("<") && !p.text.includes("![") ? <Markdown source={p.text} label={copy.notes} className={s.markdown} /> : null;
    case "badge":
      return <span className={s.badge}>{p.color !== undefined && <span className={s.dot} style={{ background: markColor(p.color, "") || undefined }} aria-hidden="true" />}{textOf(live, p.text)}</span>;
    case "icon":
      return typeof p.text === "string" ? <span>{p.text}</span> : null;
    case "rect":
      return <div className={cls(s.rect, grow)} aria-hidden="true" style={{ ...layoutStyle(p), ...(p.bg !== undefined ? { background: markColor(p.bg, "") || undefined } : {}) }} />;
    case "spacer":
      return <div className={s.grow} aria-hidden="true" />;
    case "divider":
      return p.vertical === true ? <hr className={s.dividerV} aria-orientation="vertical" /> : <hr className={s.divider} />;
    case "progress":
      return <Progress node={node} />;
    case "gauge":
      return <Gauge node={node} />;
    case "list":
    case "timeline":
      return <Rows node={node} />;
    case "table":
      return <Table node={node} />;
    case "link": {
      const href = safeHref(p.url);
      const t = textOf(live, p.text) || (typeof p.url === "string" ? p.url : "");
      return href ? <a className={s.link} href={href} target="_blank" rel="noopener noreferrer">{t}</a> : <span>{t}</span>;
    }
    case "image": {
      const src = safePng(p.url);
      return src ? <img className={s.image} src={src} alt={typeof p.alt === "string" ? p.alt : ""} /> : null;
    }
    case "svg":
      return <SvgNode source={p.svg} />;
    case "canvas":
      return <CanvasNode ops={p.ops} />;
    case "chart":
      return <ChartNode node={node} />;
    case "button":
      return <ButtonNode node={node} />;
    case "pager":
    case "carousel":
      return <Pager node={node} />;
    case "tabs":
      return <Tabs node={node} />;
    case "accordion":
      return <Accordion node={node} />;
    case "checkbox":
    case "switch":
    case "slider":
    case "input":
    case "textarea":
    case "select":
    case "radio":
    case "segmented":
    case "date":
    case "time":
      return <Control node={node} />;
    default:
      return null;
  }
}

/** A text prop: a literal, or an expression's value as words. */
function textOf(live: Live, v: unknown): string {
  if (v === undefined) return "";
  return display(evaluate(v, live.state));
}

function TextNode({ node }: { node: LNode }) {
  const live = useLive();
  const p = node.props;
  if (waits(live, p.text)) return <Waiting />;
  const lines = typeof p.maxLines === "number" && p.maxLines > 0 ? Math.trunc(p.maxLines) : undefined;
  const size = p.display === true ? "display" : textSize(p.size);
  return (
    <p
      className={cls(s.text, s.textSize[size], p.bold === true && s.bold, p.italic === true && s.italic, p.mono === true && s.mono, lines !== undefined && s.clamp, alignOf(p.align))}
      style={lines !== undefined ? { maxHeight: `calc(${String(lines)} * 1lh)` } : undefined}
    >
      {textOf(live, p.text)}
    </p>
  );
}

function bounds(p: Record<string, unknown>): [number, number] {
  const lo = typeof p.min === "number" && Number.isFinite(p.min) ? p.min : 0;
  const hi = typeof p.max === "number" && Number.isFinite(p.max) && p.max > lo ? p.max : lo + 100;
  return [lo, hi];
}

function numberOf(live: Live, v: unknown): number | null {
  const x = evaluate(v, live.state);
  return typeof x === "number" ? x : null;
}

function Progress({ node }: { node: LNode }) {
  const live = useLive();
  const reducedMotion = useReducedMotion();
  const p = node.props;
  const label = textOf(live, p.label);
  const v = numberOf(live, p.value);
  if (v === null) return waits(live, p.value) ? <Waiting /> : null;
  const [lo, hi] = bounds(p);
  const frac = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  const unit = typeof p.unit === "string" ? p.unit : "";
  return (
    <div className={s.meter}>
      <div className={s.meterHead}><span>{label}</span><span className={s.meterValue}>{display(v)}{unit}</span></div>
      <div role="progressbar" aria-label={label || undefined} aria-valuenow={v} aria-valuemin={lo} aria-valuemax={hi} className={s.track}>
        <m.div className={s.fillBar} initial={false} animate={{ scaleX: frac }} transition={reduced(motion.card, reducedMotion)} style={{ ...(p.color !== undefined ? { background: markColor(p.color, "") || undefined } : {}) }} />
      </div>
    </div>
  );
}

/** The gauge's fill in the spec's colour, when it names one this card can use. */
function gaugeStroke(color: unknown): { style?: { stroke: string } } {
  const stroke = color !== undefined ? markColor(color, "") : "";
  return stroke ? { style: { stroke } } : {};
}

function Gauge({ node }: { node: LNode }) {
  const live = useLive();
  const reducedMotion = useReducedMotion();
  const p = node.props;
  const label = textOf(live, p.label);
  const v = numberOf(live, p.value);
  if (v === null) return waits(live, p.value) ? <Waiting /> : null;
  const [lo, hi] = bounds(p);
  const frac = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  const unit = typeof p.unit === "string" ? p.unit : "";
  const arc = "M10 60 A50 50 0 0 1 110 60";
  return (
    <div role="meter" aria-label={label || undefined} aria-valuenow={v} aria-valuemin={lo} aria-valuemax={hi} className={s.gauge}>
      <svg viewBox="0 0 120 66" className={s.gaugeSvg} aria-hidden="true">
        <path d={arc} pathLength={100} className={s.gaugeTrack} strokeWidth={10} />
        <m.path d={arc} pathLength={100} className={s.gaugeFill} strokeWidth={10} strokeDasharray="100" initial={false} animate={{ strokeDashoffset: 100 - frac * 100 }} transition={reduced(motion.card, reducedMotion)} {...gaugeStroke(p.color)} />
      </svg>
      <span className={s.gaugeValue}>{display(v)}{unit}</span>
      {label && <span className={s.gaugeLabel}>{label}</span>}
    </div>
  );
}

function Rows({ node }: { node: LNode }) {
  const live = useLive();
  const rows = Array.isArray(node.props.rows) ? node.props.rows.slice(0, 40) : [];
  const Tag = node.type === "timeline" ? "ol" : "ul";
  return (
    <Tag className={s.list}>
      {rows.map((r: unknown, i) => {
        const row = (typeof r === "object" && r !== null ? r : {}) as Record<string, unknown>;
        const sub = textOf(live, row.sub);
        const badge = textOf(live, row.badge);
        return (
          <li key={String(i)} className={node.type === "timeline" ? s.timelineRow : s.listRow}>
            {row.color !== undefined && <span className={s.dot} aria-hidden="true" style={{ background: markColor(row.color, "") || undefined }} />}
            <span className={s.rowText}>
              <span>{textOf(live, row.text)}</span>
              {sub && <span className={s.rowSub}>{sub}</span>}
            </span>
            {badge && <span className={s.badge}>{badge}</span>}
          </li>
        );
      })}
    </Tag>
  );
}

function Table({ node }: { node: LNode }) {
  const live = useLive();
  const headers = Array.isArray(node.props.headers) ? node.props.headers.filter((h): h is string => typeof h === "string").slice(0, 8) : [];
  const rows = Array.isArray(node.props.rows) ? node.props.rows.slice(0, 40).filter(Array.isArray) : [];
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        {headers.length > 0 && <thead><tr>{headers.map((h, i) => <th key={`${String(i)}-${h}`} scope="col">{h}</th>)}</tr></thead>}
        <tbody>
          {rows.map((r: unknown[], i) => (
            <tr key={String(i)}>{r.slice(0, 8).map((c, j) => <td key={String(j)}>{textOf(live, c)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SvgTree({ el }: { el: SvgEl }): ReactNode {
  const props: Record<string, string> = {};
  for (const [k, v] of Object.entries(el.attrs)) props[k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
  return createElement(el.tag, props, ...el.children.map((c, i) => <SvgTree key={`${String(i)}-${c.tag}`} el={c} />));
}

function SvgNode({ source }: { source: unknown }) {
  const tree = useMemo(() => (typeof source === "string" ? safeSvg(source) : undefined), [source]);
  if (!tree) return null;
  const title = tree.children.find((c) => c.tag === "title");
  return (
    <svg {...tree.attrs} role="img" aria-label={copy.drawing} className={s.drawing}>
      {tree.children.filter((c) => c !== title).map((c, i) => <SvgTree key={`${String(i)}-${c.tag}`} el={c} />)}
    </svg>
  );
}

function CanvasNode({ ops }: { ops: unknown }) {
  const shapes = useMemo(() => canvasShapes(ops), [ops]);
  if (shapes.length === 0) return null;
  const b = shapesBox(shapes);
  return (
    <svg viewBox={`${String(b.x)} ${String(b.y)} ${String(b.w)} ${String(b.h)}`} role="img" aria-label={copy.drawing} className={s.drawing}>
      {shapes.map((sh, i) => createElement(sh.tag, { key: String(i), fill: "none", stroke: "currentColor", ...sh.attrs }))}
    </svg>
  );
}

const BOX = { w: 300, h: 140 };

function ChartNode({ node }: { node: LNode }) {
  const live = useLive();
  const reducedMotion = useReducedMotion();
  const p = node.props;
  const kind: ChartKind = (CHART_KINDS as readonly string[]).includes(String(p.kind)) ? (p.kind as ChartKind) : "line";
  const title = textOf(live, p.title);
  const labels = Array.isArray(p.labels) ? p.labels.filter((l): l is string => typeof l === "string") : [];
  const series = (Array.isArray(p.series) ? p.series : []).slice(0, 6).map((raw: unknown) => {
    const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const values = typeof o.values === "object" && o.values !== null && !Array.isArray(o.values) ? evaluate(o.values, live.state) : o.values;
    return { label: typeof o.label === "string" ? o.label : "", values, ...(typeof o.color === "string" ? { color: o.color } : {}) };
  });
  const model = chartModel(kind, labels, series, BOX);
  const color = (i: number, c?: string) => markColor(c, SERIES[i % SERIES.length] ?? "");
  const draw = reducedMotion ? { duration: 0 } : { duration: 0.6 };
  const r = Math.min(BOX.w, BOX.h) / 2 - 4;
  return (
    <figure className={s.chart} style={{ margin: 0 }}>
      {title && <figcaption className={s.chartTitle}>{title}</figcaption>}
      <svg viewBox={`-4 -4 ${String(BOX.w + 8)} ${String(BOX.h + 8)}`} className={s.chartSvg} role="img" aria-label={copy.chart(title)}>
        {(kind === "pie" || kind === "donut")
          ? model.slices.map((sl, i) => <path key={`${String(i)}-${sl.label}`} d={slicePath(sl, BOX.w / 2, BOX.h / 2, r, kind === "donut" ? r * 0.6 : 0)} fill={color(i)} />)
          : (
            <>
              <line x1={0} y1={BOX.h} x2={BOX.w} y2={BOX.h} className={s.axis} />
              <text x={0} y={-6} className={s.axisText}>{display(model.max)}</text>
              <text x={0} y={BOX.h - 4} className={s.axisText}>{model.min !== 0 ? display(model.min) : ""}</text>
              {model.bars.map((b, i) => <m.rect key={String(i)} x={b.x} width={b.w} rx={2} fill={color(b.series, series[b.series]?.color)} initial={false} animate={{ y: b.y, height: b.h }} transition={draw} />)}
              {model.series.map((sr, i) => {
                const c = color(i, sr.color);
                if (kind === "scatter") return <g key={`${String(i)}-${sr.label}`}>{sr.points.map(([x, y], j) => <circle key={String(j)} cx={x} cy={y} r={3.5} fill={c} />)}</g>;
                if (sr.points.length === 0) return null;
                const d = linePath(sr.points);
                const first = sr.points[0];
                const last = sr.points.at(-1);
                return (
                  <g key={`${String(i)}-${sr.label}`}>
                    {kind === "area" && first && last && <path d={`${d}L${String(last[0])} ${String(BOX.h)}L${String(first[0])} ${String(BOX.h)}Z`} fill={c} fillOpacity={0.16} />}
                    <m.path d={d} fill="none" stroke={c} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" initial={reducedMotion ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={draw} />
                  </g>
                );
              })}
            </>
          )}
      </svg>
      {(model.series.length > 1 || model.slices.length > 0 || model.bars.length > 0) && (
        <ul className={s.legend}>
          {(model.slices.length > 0 ? model.slices.map((sl) => sl.label) : series.map((sr) => sr.label)).map((l, i) => (
            <li key={`${String(i)}-${l}`} className={s.legendItem}><span className={s.dot} style={{ background: color(i, model.slices.length > 0 ? undefined : series[i]?.color) }} aria-hidden="true" />{l}</li>
          ))}
        </ul>
      )}
    </figure>
  );
}

function ButtonNode({ node }: { node: LNode }) {
  const live = useLive();
  const nav = use(NavCtx);
  const [verdict, setVerdict] = useState<boolean | undefined>(undefined);
  const text = textOf(live, node.props.text);
  const onClick = () => {
    const r = live.act(node.props.action);
    if (r.missing !== undefined) return;
    setVerdict(r.correct);
    if (r.nav && nav) nav(r.nav);
  };
  return (
    <span className={s.row}>
      <button type="button" className={s.button} onClick={onClick}>{text}</button>
      <span role="status" className={verdict === undefined ? undefined : verdict ? s.verdict.right : s.verdict.wrong}>
        {verdict === undefined ? "" : verdict ? copy.right : copy.notQuite}
      </span>
    </span>
  );
}

const startPage = (node: LNode) => {
  const n = typeof node.props.page === "number" ? Math.trunc(node.props.page) : 0;
  return Math.max(0, Math.min(node.children.length - 1, n));
};

function Pager({ node }: { node: LNode }) {
  const reducedMotion = useReducedMotion();
  const [at, setAt] = useState(() => startPage(node));
  const [dir, setDir] = useState(1);
  const n = node.children.length;
  const go = (to: number) => {
    const next = Math.max(0, Math.min(n - 1, to));
    setDir(next >= at ? 1 : -1);
    setAt(next);
  };
  const onNav = (nav: Nav) => { go(nav.kind === "next" ? at + 1 : nav.kind === "prev" ? at - 1 : nav.to); };
  const child = node.children[at];
  const dots = node.props.dots !== false;
  const slide = reducedMotion ? 0 : 24;
  return (
    <NavCtx value={onNav}>
      <div role="group" aria-label={copy.page(at + 1, n)} className={s.pager}>
        <AnimatePresence initial={false} custom={dir}>
          <m.div
            key={at}
            className={s.page}
            initial={{ opacity: 0, x: dir * slide }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -dir * slide, position: "absolute" }}
            transition={reduced(motion.card, reducedMotion)}
          >
            {child && <Node node={child} />}
          </m.div>
        </AnimatePresence>
        {dots && n > 1 && (
          <div className={s.pagerFoot}>
            {node.children.map((_, i) => (
              <button key={String(i)} type="button" className={s.pageDot} aria-label={copy.goPage(i + 1)} aria-current={i === at ? "true" : undefined} onClick={() => { go(i); }} />
            ))}
          </div>
        )}
      </div>
    </NavCtx>
  );
}

const labelAt = (node: LNode, i: number): string => {
  const raw: unknown = node.props.labels;
  const ls: readonly unknown[] = Array.isArray(raw) ? (raw as unknown[]) : [];
  const l = ls[i];
  return typeof l === "string" && l ? l : String(i + 1);
};

function Tabs({ node }: { node: LNode }) {
  const id = useId();
  const [at, setAt] = useState(() => startPage(node));
  const n = node.children.length;
  const onNav = (nav: Nav) => { setAt(Math.max(0, Math.min(n - 1, nav.kind === "next" ? at + 1 : nav.kind === "prev" ? at - 1 : nav.to))); };
  const child = node.children[at];
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    setAt((cur) => (cur + (e.key === "ArrowRight" ? 1 : n - 1)) % n);
  };
  return (
    <NavCtx value={onNav}>
      <div className={s.section}>
        <div role="tablist" className={s.tabs} onKeyDown={onKey}>
          {node.children.map((_, i) => (
            <button key={String(i)} type="button" role="tab" id={`${id}-t${String(i)}`} aria-selected={i === at} aria-controls={`${id}-p`} tabIndex={i === at ? 0 : -1} className={s.tab} onClick={() => { setAt(i); }}>
              {labelAt(node, i)}
              {i === at && <m.span layoutId={`${id}-ink`} className={s.tabInk} />}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`${id}-p`} aria-labelledby={`${id}-t${String(at)}`}>{child && <Node node={child} />}</div>
      </div>
    </NavCtx>
  );
}

function Accordion({ node }: { node: LNode }) {
  const id = useId();
  const [open, setOpen] = useState<ReadonlySet<number>>(() => (typeof node.props.page === "number" ? new Set([startPage(node)]) : new Set()));
  const reducedMotion = useReducedMotion();
  const toggle = (i: number) => {
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };
  return (
    <div className={s.accordion}>
      {node.children.map((c, i) => (
        <div key={`${String(i)}-${c.type}`}>
          <button type="button" className={s.fold} aria-expanded={open.has(i)} aria-controls={`${id}-${String(i)}`} onClick={() => { toggle(i); }}>
            {labelAt(node, i)}
            <span className={s.foldChevron} aria-hidden="true">›</span>
          </button>
          <AnimatePresence initial={false}>
            {open.has(i) && (
              <m.div id={`${id}-${String(i)}`} className={s.foldBody} initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={reduced(motion.card, reducedMotion)}>
                <Node node={c} />
              </m.div>
            )}
          </AnimatePresence>
        </div>
      ))}
    </div>
  );
}

function Control({ node }: { node: LNode }) {
  const live = useLive();
  const name = useId();
  const p = node.props;
  const key = typeof p.bind === "string" ? p.bind : "";
  const label = textOf(live, p.label) || key;
  const value = read(live.state, key);
  const set = (v: Val) => { live.setKey(key, v); };
  const str = value === null || Array.isArray(value) ? "" : String(value);
  switch (node.type) {
    case "checkbox":
      return (
        <label className={s.fieldRow}>
          <input type="checkbox" className={s.check} checked={truthy(value)} onChange={(e) => { set(e.currentTarget.checked); }} />
          {label}
        </label>
      );
    case "switch":
      return (
        <span className={s.fieldRow}>
          <button type="button" role="switch" aria-checked={truthy(value)} aria-label={label} className={s.toggle} onClick={() => { set(!truthy(value)); }}>
            <span className={s.knob} aria-hidden="true" />
          </button>
          <span aria-hidden="true">{label}</span>
        </span>
      );
    case "slider": {
      const [lo, hi] = bounds(p);
      const step = typeof p.step === "number" && p.step > 0 ? p.step : 1;
      const unit = typeof p.unit === "string" ? p.unit : "";
      const n = typeof value === "number" ? value : lo;
      return (
        <div className={s.field}>
          <span className={s.meterHead}><span aria-hidden="true">{label}</span><span className={s.meterValue}>{display(n)}{unit}</span></span>
          <input type="range" className={s.slider} aria-label={label} min={lo} max={hi} step={step} value={n} onChange={(e) => { set(Number(e.currentTarget.value)); }} />
        </div>
      );
    }
    case "input":
    case "date":
    case "time":
      return (
        <div className={s.field}>
          <span aria-hidden="true">{label}</span>
          <input
            type={node.type === "input" ? "text" : node.type}
            className={s.input}
            aria-label={label}
            value={str}
            placeholder={typeof p.placeholder === "string" ? p.placeholder : undefined}
            maxLength={typeof p.maxLength === "number" ? p.maxLength : 512}
            onChange={(e) => { set(e.currentTarget.value); }}
          />
        </div>
      );
    case "textarea":
      return (
        <div className={s.field}>
          <span aria-hidden="true">{label}</span>
          <textarea className={s.textarea} aria-label={label} value={str} placeholder={typeof p.placeholder === "string" ? p.placeholder : undefined} maxLength={typeof p.maxLength === "number" ? p.maxLength : 512} onChange={(e) => { set(e.currentTarget.value); }} />
        </div>
      );
    case "select": {
      const opts = options(p.options);
      return (
        <div className={s.field}>
          <span aria-hidden="true">{label}</span>
          <select className={s.input} aria-label={label} value={str} onChange={(e) => { set(pick(opts, e.currentTarget.value)); }}>
            {value === null && <option value="" disabled>{" "}</option>}
            {opts.map((o, i) => <option key={`${String(i)}-${o.label}`} value={String(o.value)}>{o.label}</option>)}
          </select>
        </div>
      );
    }
    case "radio":
    case "segmented": {
      const opts = options(p.options);
      const seg = node.type === "segmented";
      return (
        <fieldset className={s.fieldset}>
          <legend className={s.legendText}>{label}</legend>
          <div className={seg ? s.segments : s.column}>
            {opts.map((o, i) => (
              <label key={`${String(i)}-${o.label}`} className={seg ? s.segment : s.fieldRow}>
                <input type="radio" name={name} className={seg ? s.hiddenInput : s.check} checked={value === o.value} onChange={() => { set(o.value); }} />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>
      );
    }
    default:
      return null;
  }
}

const pick = (opts: readonly Option[], v: string): Val => opts.find((o) => String(o.value) === v)?.value ?? null;
