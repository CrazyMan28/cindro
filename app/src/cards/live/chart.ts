/**
 * Chart and canvas geometry for a live card (L03), as numbers LiveBody draws in SVG: line, area,
 * bar, pie, donut and scatter (WidgetSpec `chartSeries`), and canvas ops (WidgetSpec `canvas`).
 */
export type ChartKind = "line" | "bar" | "area" | "pie" | "donut" | "scatter";
export const CHART_KINDS: readonly ChartKind[] = ["line", "bar", "area", "pie", "donut", "scatter"];

export interface SeriesIn {
  label: string;
  values: unknown;
  color?: string;
}
export interface SeriesOut {
  label: string;
  color?: string;
  points: [number, number][];
}
export interface Bar { x: number; y: number; w: number; h: number; series: number; }
export interface Slice { label: string; value: number; start: number; end: number; }
export interface ChartModel {
  kind: ChartKind;
  min: number;
  max: number;
  series: SeriesOut[];
  bars: Bar[];
  slices: Slice[];
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, 96) : []);
const TAU = Math.PI * 2;

/** The value range, padded so a flat series still has height; bars and areas start at zero. */
function range(values: number[], fromZero: boolean): [number, number] {
  if (values.length === 0) return [0, 1];
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (fromZero) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  if (hi === lo) {
    hi += 1;
    lo -= fromZero && lo === 0 ? 0 : 1;
  }
  return [lo, hi];
}

export function chartModel(kind: ChartKind, labels: readonly string[], series: readonly SeriesIn[], box: { w: number; h: number }): ChartModel {
  const ss = series.slice(0, 6);
  const out: ChartModel = { kind, min: 0, max: 1, series: [], bars: [], slices: [] };
  if (kind === "pie" || kind === "donut") {
    const first = ss[0];
    const vals = list(first?.values).map((v) => (isNum(v) && v > 0 ? v : 0));
    const total = vals.reduce((a, b) => a + b, 0);
    if (total <= 0) return out;
    let at = 0;
    vals.forEach((v, i) => {
      if (v <= 0) return;
      const end = at + (v / total) * TAU;
      out.slices.push({ label: labels[i] ?? String(i + 1), value: v, start: at, end });
      at = end;
    });
    const last = out.slices.at(-1);
    if (last) last.end = TAU;
    return out;
  }
  if (kind === "scatter") {
    const pts = ss.map((s) => list(s.values).filter((p): p is { x: number; y: number } => isObj(p) && isNum(p.x) && isNum(p.y)));
    const [xl, xh] = range(pts.flat().map((p) => p.x), false);
    const [yl, yh] = range(pts.flat().map((p) => p.y), false);
    out.min = yl;
    out.max = yh;
    out.series = ss.map((s, i) => ({ label: s.label, ...(s.color ? { color: s.color } : {}), points: (pts[i] ?? []).map((p) => [((p.x - xl) / (xh - xl)) * box.w, box.h - ((p.y - yl) / (yh - yl)) * box.h] as [number, number]) }));
    return out;
  }
  const nums = ss.map((s) => list(s.values).map((v) => (isNum(v) ? v : null)));
  const [lo, hi] = range(nums.flat().filter(isNum), kind === "bar" || kind === "area");
  out.min = lo;
  out.max = hi;
  const y = (v: number) => box.h - ((v - lo) / (hi - lo)) * box.h;
  if (kind === "bar") {
    const n = Math.max(1, ...nums.map((v) => v.length));
    const slot = box.w / n;
    const bw = (slot * 0.7) / Math.max(1, nums.length);
    const zero = y(Math.max(lo, Math.min(hi, 0)));
    nums.forEach((vals, si) => {
      vals.forEach((v, i) => {
        if (v === null) return;
        const top = Math.min(y(v), zero);
        out.bars.push({ x: i * slot + slot * 0.15 + si * bw, y: top, w: bw, h: Math.abs(zero - y(v)), series: si });
      });
    });
    return out;
  }
  out.series = ss.map((s, si) => {
    const vals = nums[si] ?? [];
    const step = vals.length > 1 ? box.w / (vals.length - 1) : 0;
    const points: [number, number][] = [];
    vals.forEach((v, i) => { if (v !== null) points.push([i * step, y(v)]); });
    return { label: s.label, ...(s.color ? { color: s.color } : {}), points };
  });
  return out;
}

/** An SVG path through points (`M x y L x y …`). */
export const linePath = (pts: readonly [number, number][]): string => pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${String(round(x))} ${String(round(y))}`).join("");
const round = (n: number) => Math.round(n * 100) / 100;

/** A pie or donut slice's path, centred in the box. */
export function slicePath(s: Slice, cx: number, cy: number, r: number, inner: number): string {
  const full = s.end - s.start >= TAU - 1e-9;
  const pt = (a: number, rr: number) => `${String(round(cx + rr * Math.sin(a)))} ${String(round(cy - rr * Math.cos(a)))}`;
  if (full) {
    const ring = `M${pt(0, r)}A${String(r)} ${String(r)} 0 1 1 ${pt(Math.PI, r)}A${String(r)} ${String(r)} 0 1 1 ${pt(0, r)}Z`;
    return inner > 0 ? `${ring}M${pt(0, inner)}A${String(inner)} ${String(inner)} 0 1 0 ${pt(Math.PI, inner)}A${String(inner)} ${String(inner)} 0 1 0 ${pt(0, inner)}Z` : ring;
  }
  const large = s.end - s.start > Math.PI ? 1 : 0;
  if (inner <= 0) return `M${String(cx)} ${String(cy)}L${pt(s.start, r)}A${String(r)} ${String(r)} 0 ${String(large)} 1 ${pt(s.end, r)}Z`;
  return `M${pt(s.start, r)}A${String(r)} ${String(r)} 0 ${String(large)} 1 ${pt(s.end, r)}L${pt(s.end, inner)}A${String(inner)} ${String(inner)} 0 ${String(large)} 0 ${pt(s.start, inner)}Z`;
}

export interface Shape { tag: "circle" | "rect" | "line" | "ellipse" | "path"; attrs: Record<string, string | number>; }

const COLOR = /^(#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|transparent)$/;
const inRange = (v: unknown, lo = -2048, hi = 2048): v is number => isNum(v) && v >= lo && v <= hi;

/** Canvas ops as SVG shapes; an op Core wouldn't take is dropped. */
export function canvasShapes(ops: unknown): Shape[] {
  const out: Shape[] = [];
  for (const op of list(ops).slice(0, 80)) {
    if (!isObj(op)) continue;
    const paint: Record<string, string | number> = {};
    if (typeof op.fill === "string" && COLOR.test(op.fill)) paint.fill = op.fill;
    if (typeof op.stroke === "string" && COLOR.test(op.stroke)) paint.stroke = op.stroke;
    if (inRange(op.width, 0, 64)) paint.strokeWidth = op.width;
    switch (op.op) {
      case "circle":
        if (inRange(op.x) && inRange(op.y) && inRange(op.r, 0)) out.push({ tag: "circle", attrs: { cx: op.x, cy: op.y, r: op.r, ...paint } });
        break;
      case "ellipse":
        if (inRange(op.x) && inRange(op.y) && inRange(op.rx, 0) && inRange(op.ry, 0)) out.push({ tag: "ellipse", attrs: { cx: op.x, cy: op.y, rx: op.rx, ry: op.ry, ...paint } });
        break;
      case "rect":
        if (inRange(op.x) && inRange(op.y) && inRange(op.w, 0) && inRange(op.h, 0)) out.push({ tag: "rect", attrs: { x: op.x, y: op.y, width: op.w, height: op.h, ...(inRange(op.radius, 0, 64) ? { rx: op.radius } : {}), ...paint } });
        break;
      case "line":
        if (inRange(op.x1) && inRange(op.y1) && inRange(op.x2) && inRange(op.y2)) out.push({ tag: "line", attrs: { x1: op.x1, y1: op.y1, x2: op.x2, y2: op.y2, ...paint } });
        break;
      case "path": {
        const pts = list(op.points).slice(0, 160).filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && inRange(p[0]) && inRange(p[1]));
        if (pts.length < 2) break;
        out.push({ tag: "path", attrs: { d: `${linePath(pts)}${op.close === true ? "Z" : ""}`, ...paint } });
        break;
      }
      default:
        break;
    }
  }
  return out;
}

/** The bounding box of shapes, for the canvas's viewBox. */
export function shapesBox(shapes: readonly Shape[]): { x: number; y: number; w: number; h: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const s of shapes) {
    const a = s.attrs as Record<string, number>;
    if (s.tag === "circle") { add((a.cx ?? 0) - (a.r ?? 0), (a.cy ?? 0) - (a.r ?? 0)); add((a.cx ?? 0) + (a.r ?? 0), (a.cy ?? 0) + (a.r ?? 0)); }
    else if (s.tag === "ellipse") { add((a.cx ?? 0) - (a.rx ?? 0), (a.cy ?? 0) - (a.ry ?? 0)); add((a.cx ?? 0) + (a.rx ?? 0), (a.cy ?? 0) + (a.ry ?? 0)); }
    else if (s.tag === "rect") { add(a.x ?? 0, a.y ?? 0); add((a.x ?? 0) + (a.width ?? 0), (a.y ?? 0) + (a.height ?? 0)); }
    else if (s.tag === "line") { add(a.x1 ?? 0, a.y1 ?? 0); add(a.x2 ?? 0, a.y2 ?? 0); }
    else for (const m of String(s.attrs.d).matchAll(/(-?[\d.]+) (-?[\d.]+)/g)) add(Number(m[1]), Number(m[2]));
  }
  if (!Number.isFinite(x0)) return { x: 0, y: 0, w: 1, h: 1 };
  const pad = 2;
  return { x: x0 - pad, y: y0 - pad, w: Math.max(1, x1 - x0 + pad * 2), h: Math.max(1, y1 - y0 + pad * 2) };
}
