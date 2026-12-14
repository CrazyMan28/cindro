/**
 * Roving focus for a group with one tab stop (WAI-ARIA radio group, BRIEF §4 "arrow keys move
 * through lists"): the index a key moves to, or undefined for keys the group leaves alone.
 */
export function rovingTarget(key: string, from: number, count: number, axis: "both" | "vertical" = "both"): number | undefined {
  if (count <= 0) return undefined;
  const next = axis === "both" ? ["ArrowRight", "ArrowDown"] : ["ArrowDown"];
  const prev = axis === "both" ? ["ArrowLeft", "ArrowUp"] : ["ArrowUp"];
  if (next.includes(key)) return (from + 1) % count;
  if (prev.includes(key)) return (from - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}
