/**
 * Every method the app declares must be one Core actually handles (ARCHITECTURE 4.1), or be a
 * known Core gap in docs/FEATURES.md. This reads Core's dispatch chains straight from the C++.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DISPATCH = /\b(?:m|method|req\.method)\s*==\s*QStringLiteral\("([a-z0-9_.]+)"\)/g;

/** Method names Core dispatches, from daemon/src/ControlServer*.cpp and DeviceServer.cpp. */
export function coreMethods(repo: string): Set<string> {
  const dir = join(repo, "daemon", "src");
  const files = readdirSync(dir).filter((f) => /^ControlServer.*\.cpp$/.test(f) || f === "DeviceServer.cpp");
  const out = new Set<string>();
  for (const f of files) for (const m of readFileSync(join(dir, f), "utf8").matchAll(DISPATCH)) if (m[1]) out.add(m[1]);
  return out;
}

/** Names in the "Core gaps summary" table of app/docs/FEATURES.md (`search.*` covers a family). */
export function coreGaps(repo: string): Set<string> {
  const text = readFileSync(join(repo, "app", "docs", "FEATURES.md"), "utf8");
  const start = text.indexOf("## Core gaps summary");
  if (start < 0) return new Set();
  const rest = text.slice(start + 1);
  const section = rest.slice(0, rest.search(/\n## /) >>> 0);
  const out = new Set<string>();
  for (const line of section.split("\n")) {
    if (!line.startsWith("|")) continue;
    const first = line.split("|")[1] ?? "";
    for (const m of first.matchAll(/`([a-z0-9_]+(?:\.[a-z0-9_*]+)+)`/g)) if (m[1]) out.add(m[1]);
  }
  return out;
}

const covered = (name: string, gaps: Set<string>) =>
  gaps.has(name) || [...gaps].some((g) => g.endsWith(".*") && name.startsWith(g.slice(0, -1)));

/** App method names that Core does not handle and FEATURES.md does not list as a gap. */
export function checkRegistry(names: readonly string[], core: Set<string>, gaps: Set<string>): string[] {
  return names.filter((n) => !core.has(n) && !covered(n, gaps));
}
