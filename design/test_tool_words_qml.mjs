#!/usr/bin/env node
// Checks that the desktop tool-row words (desktop/qml/ToolWords.js, a QML
// `.pragma library`, shared by Linux and Windows) reproduce
// design/tool-words.json, the same fixture Android's ToolWordsTest.kt reads.
//
//   node design/test_tool_words_qml.mjs            # check
//   node design/test_tool_words_qml.mjs --bare     # print the "bare" table from the JS
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "desktop/qml/ToolWords.js"), "utf8")
  .replace(/^\s*\.pragma\s+library\s*$/m, "");
const W = {};
vm.createContext(W);
vm.runInContext(src, W);

if (process.argv.includes("--bare")) {
  const bare = {};
  for (const tool of W.knownTools()) bare[tool] = [W.describe(tool, "", false, ""), W.describe(tool, "", true, "")];
  console.log(JSON.stringify(bare, null, 1));
  process.exit(0);
}

const fx = JSON.parse(readFileSync(join(root, "design/tool-words.json"), "utf8"));
const failures = [];
let checked = 0;
const eq = (label, got, want) => {
  checked++;
  if (got !== want) failures.push(`${label}\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`);
};

for (const c of fx.cases) {
  const args = c.argsText !== undefined ? c.argsText : JSON.stringify(c.args);
  eq(`${c.name} running`, W.describe(c.name, args, false, c.label || ""), c.running);
  eq(`${c.name} done`, W.describe(c.name, args, true, c.label || ""), c.done);
}
for (const c of fx.clean) eq(`clean ${JSON.stringify(c.in)}`, W.clean(c.in), c.out);
for (const c of fx.reveal) eq(`reveal ${JSON.stringify(c.in)}`, W.reveal(c.in), c.out);

eq("groups == fixture groups", JSON.stringify(typeof W.knownGroups === "function" ? [...W.knownGroups()].sort() : null),
   JSON.stringify([...fx.groups].sort()));
eq("servers == fixture servers", JSON.stringify(typeof W.knownServers === "function" ? [...W.knownServers()].sort() : null),
   JSON.stringify([...fx.servers].sort()));

// The sentence is a UI-thread binding: a huge argument must cost about one
// JSON.parse, not a character-by-character walk of every megabyte.
const huge = JSON.stringify({ title: "Fix it " + "x".repeat(4 * 1024 * 1024) });
const started = process.hrtime.bigint();
for (let i = 0; i < 3; i++) W.describe("start_job", huge, true, "");
const ms = Number(process.hrtime.bigint() - started) / 1e6 / 3;
checked++;
if (ms > 150) failures.push(`describe() of a 4 MB argument took ${ms.toFixed(0)} ms (limit 150 ms)`);

const known = [...W.knownTools()].sort();
const listed = Object.keys(fx.bare).sort();
eq("known tools == fixture bare table", JSON.stringify(known), JSON.stringify(listed));
for (const [tool, [running, done]] of Object.entries(fx.bare)) {
  eq(`bare ${tool} running`, W.describe(tool, "", false, ""), running);
  eq(`bare ${tool} done`, W.describe(tool, "", true, ""), done);
}

if (failures.length) {
  console.error(`FAIL: ${failures.length} of ${checked} checks\n  ` + failures.join("\n  "));
  process.exit(1);
}
console.log(`tool words: ${checked} checks against design/tool-words.json passed`);
