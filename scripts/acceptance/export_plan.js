#!/usr/bin/env node
// Exports the prototype's data as JSON for the Python acceptance tools (no browser needed).
//   node scripts/acceptance/export_plan.js scenarios   -> [{id,title,dirs,steps:[..],checks:[..]}]
//   node scripts/acceptance/export_plan.js build       -> {milestones:[{id,t,scenarios}], epics:[{id,m,t}], e2e, rules}
// build applies build-detail.js on top of build-plan.js, exactly like gen-implementation-plan.js.
const fs = require('fs'), path = require('path'), vm = require('vm');
const P = path.join(__dirname, '..', '..', 'docs', 'redesign', 'prototype');
const what = process.argv[2];

if (what === 'scenarios') {
  // scenarios.js is browser code; only its top-level SCENARIOS array literal is evaluated here
  // (step and check bodies are functions that never run).
  const ctx = { document: { querySelector: () => null, querySelectorAll: () => [] }, setTimeout, console };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(P, 'scenarios.js'), 'utf8') + '\n;globalThis.__S = SCENARIOS;', ctx);
  const out = ctx.__S.map(s => ({ id: s.id, title: s.title, dirs: s.dirs, steps: s.steps.map(x => x[0]), checks: s.checks.map(x => x[0]) }));
  process.stdout.write(JSON.stringify(out));
} else if (what === 'build') {
  const B = require(path.join(P, 'build-plan.js'));
  const { BUILD_DETAIL, bdApply } = require(path.join(P, 'build-detail.js'));
  bdApply(B, BUILD_DETAIL);
  process.stdout.write(JSON.stringify({
    milestones: B.milestones.map(m => ({ id: m.id, t: m.t, scenarios: m.scenarios || [] })),
    epics: B.epics.map(e => ({ id: e.id, m: e.m, t: e.t })),
    e2e: B.e2e.map(([name, m, epics]) => ({ name, m, epics })),
    rules: B.rules.map(([t, epics]) => ({ t, epics })),
  }));
} else {
  process.stderr.write('usage: export_plan.js scenarios|build\n');
  process.exit(2);
}
