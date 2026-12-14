/**
 * A card's `svg` (L03), re-read with DOMParser and rebuilt from Core's allow-list
 * (WidgetSpec `svg`): only these elements and attributes, no `url(`, no namespaces. The result
 * is plain data that LiveBody turns into React elements; no markup from the card reaches the page.
 */
export interface SvgEl {
  tag: string;
  attrs: Record<string, string>;
  children: SvgEl[];
}

const ELEMENTS: ReadonlySet<string> = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "title", "desc"]);
const ATTRS: ReadonlySet<string> = new Set(["viewBox", "width", "height", "x", "y", "cx", "cy", "r", "rx", "ry", "x1", "y1", "x2", "y2", "d", "points", "transform", "fill", "fill-rule", "fill-opacity", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-opacity", "opacity"]);
const GEOMETRY = /^[a-zA-Z0-9,.+%()\s#-]*$/;
const MAX_CHARS = 10_000;
const MAX_ELEMENTS = 80;
const MAX_DEPTH = 8;
const PAINT = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]+|rgba?\([0-9.,\s%]+\))$/;
const SVG_NS = "http://www.w3.org/2000/svg";

export function safeSvg(source: string): SvgEl | undefined {
  if (source.length > MAX_CHARS || /<!DOCTYPE|<!ENTITY|<\?/i.test(source)) return undefined;
  const doc = new DOMParser().parseFromString(source, "image/svg+xml");
  if (doc.getElementsByTagName("parsererror").length > 0) return undefined;
  const top = doc.documentElement;
  if (top.localName !== "svg") return undefined;
  if (doc.getElementsByTagName("*").length > MAX_ELEMENTS) return undefined;
  const build = (el: Element, depth: number): SvgEl | undefined => {
    if (depth > MAX_DEPTH || !ELEMENTS.has(el.localName) || (el.namespaceURI && el.namespaceURI !== SVG_NS)) return undefined;
    const attrs: Record<string, string> = {};
    for (const a of Array.from(el.attributes)) {
      if (a.namespaceURI || !ATTRS.has(a.name)) continue;
      const v = a.value;
      if (v.length > 2500 || /url/i.test(v) || !GEOMETRY.test(v)) continue;
      if ((a.name === "fill" || a.name === "stroke") && !PAINT.test(v.trim())) continue;
      attrs[a.name] = v;
    }
    const children: SvgEl[] = [];
    for (const c of Array.from(el.children)) {
      const b = build(c, depth + 1);
      if (b) children.push(b);
    }
    return { tag: el.localName, attrs, children };
  };
  return build(top, 1);
}
