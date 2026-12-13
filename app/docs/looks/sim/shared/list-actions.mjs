// Prints the action reference table used in CONTRACT.md: every Sim.act name and the payload
// fields its handler reads (p.x). Run: node list-actions.mjs > /tmp/actions.md
import { readFileSync } from "node:fs";
const files = ["engine.js", "engine-chat.js", "engine-world.js", "engine-setup.js", "demos.js"];
const rows = [];
// End of the on( ... ) call: match parentheses, skipping strings, template literals and regexes-free code.
function callEnd(src, open) {
  let depth = 0, q = null;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === "\\") { i++; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === "`") { q = c; continue; }
    if (c === "(") depth++;
    else if (c === ")") { depth--; if (depth === 0) return i + 1; }
  }
  return src.length;
}
for (const f of files) {
  const src = readFileSync(new URL(f, import.meta.url), "utf8");
  const re = /(?:Sim\.on|\bon)\("([a-zA-Z]+\.[a-zA-Z]+)",\s*(?:async\s*)?\(([^)]*)\)\s*=>/g;
  const hits = [...src.matchAll(re)];
  hits.forEach((m, i) => {
    const body = src.slice(m.index, callEnd(src, m.index + m[0].indexOf("(")));
    const args = m[2].split(",").map((x) => x.trim());
    const pn = args[1];
    const fields = pn ? [...new Set([...body.matchAll(new RegExp("\\b" + pn + "\\.([a-zA-Z]+)", "g"))].map((x) => x[1]))] : [];
    rows.push([m[1], fields, f]);
  });
}
rows.sort((a, b) => a[0].localeCompare(b[0]));
let group = "";
const out = [];
for (const [name, fields, f] of rows) {
  const g = name.split(".")[0];
  if (g !== group) { group = g; out.push("", "**" + g + "**", "", "| Action | Payload fields | File |", "|---|---|---|"); }
  out.push("| `" + name + "` | " + (fields.length ? "`{ " + fields.join(", ") + " }`" : "none") + " | " + f + " |");
}
console.log(rows.length + " actions\n" + out.join("\n"));
