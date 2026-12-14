/**
 * Every method the app declares must be one Core actually handles (ARCHITECTURE 4.1), or be a
 * known Core gap in docs/FEATURES.md. This reads Core's dispatch chains straight from the C++.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** `m == …` routes a name. `m != …` is a guard ("not handled here"), never a route. */
const DISPATCH = /\b(?:m|method|req\.method)\s*==\s*QStringLiteral\("([a-z0-9_.]+)"\)/g;
/**
 * A family Core routes by a deep prefix (two segments or more, e.g. `connector.google.watch.`):
 * every method name Core spells out under it is routed (the mail watch's `setup` is its last branch).
 */
const PREFIX = /\b(?:m|method|req\.method)\.startsWith\(QStringLiteral\("([a-z0-9_]+\.[a-z0-9_]+(?:\.[a-z0-9_]+)*\.)"\)/g;
/** A `bool ControlServer::is…Method(…)` check: Core routes every name in its set (S11). */
const ROUTE_SET = /\bbool\s+\w+::is\w+Method\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/g;
const NAME = /QStringLiteral\("([a-z0-9_]+\.[a-z0-9_.]+)"\)/g;

/** Method names Core dispatches, from daemon/src/ControlServer*.cpp and DeviceServer.cpp. */
export function coreMethods(repo: string): Set<string> {
  const dir = join(repo, "daemon", "src");
  const files = readdirSync(dir).filter((f) => /^ControlServer.*\.cpp$/.test(f) || f === "DeviceServer.cpp");
  const out = new Set<string>();
  const prefixes = new Set<string>();
  const texts = files.map((f) => readFileSync(join(dir, f), "utf8"));
  for (const text of texts) {
    for (const m of text.matchAll(DISPATCH)) if (m[1]) out.add(m[1]);
    for (const body of text.matchAll(ROUTE_SET)) for (const m of (body[1] ?? "").matchAll(NAME)) if (m[1]) out.add(m[1]);
    for (const m of text.matchAll(PREFIX)) if (m[1]) prefixes.add(m[1]);
  }
  for (const text of texts) {
    for (const m of text.matchAll(NAME)) {
      const name = m[1] ?? "";
      if ([...prefixes].some((p) => name.startsWith(p) && name.length > p.length)) out.add(name);
    }
  }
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

/**
 * CLI (app-lint runs it): `bun tools/method-inventory.ts [--repo <path>]`. Exits non-zero and
 * names every app method Core does not handle and FEATURES.md does not list as a gap.
 */
async function main(argv: readonly string[]): Promise<number> {
  const at = argv.indexOf("--repo");
  const repo = at >= 0 && argv[at + 1] ? resolve(argv[at + 1] ?? "") : join(import.meta.dirname, "..", "..");
  await import("../src/protocol/contractA/methods");
  const { methodNames } = await import("../src/protocol/contractA/registry");
  const names = methodNames().filter((n) => !n.startsWith("test."));
  const drift = checkRegistry(names, coreMethods(repo), coreGaps(repo));
  if (drift.length > 0) {
    process.stderr.write(`method inventory: Core does not handle ${drift.join(", ")} (add it to Core or to FEATURES.md's Core gaps)\n`);
    return 1;
  }
  process.stdout.write(`method inventory: ${String(names.length)} app methods, all handled by Core or listed as gaps\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
