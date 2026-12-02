#!/usr/bin/env node
// Writes docs/redesign/IMPLEMENTATION_PLAN.md from prototype/build-plan.js (single source of truth).
// Usage: node docs/redesign/gen-implementation-plan.js
const fs=require('fs'), path=require('path');
const B=require('./prototype/build-plan.js');
const {BUILD_DETAIL, bdApply}=require('./prototype/build-detail.js'); bdApply(B, BUILD_DETAIL);
const out=[]; const p=s=>out.push(s);
const all=B.epics.flatMap(e=>e.issues);
p('# Cindro implementation plan');
p('');
p('> Generated from `prototype/build-plan.js` by `gen-implementation-plan.js`. Edit the JS, then regenerate. The same data renders in the prototype’s **Build plan** tab.');
p('');
p(`How to build everything in [CINDRO_PLAN.md](CINDRO_PLAN.md) (directions 001–041), starting from the code in this repo today. **${B.milestones.length} milestones, ${B.epics.length} epics, ${all.length} issues.** Android is the only phone platform; \`iphone_app/\` gets no new work.`);
p('');
p('Issue sizes: **S** ≤ 2 days, **M** ≤ 1 week, **L** ≤ 3 weeks (split further when picked up). Areas map to repo folders:');
p('');
p('| Area | Folder |'); p('|---|---|');
for(const [k,v] of Object.entries(B.areas)) p(`| \`${k}\` | ${v} |`);
p('');
p('Every change follows the repo flow: work on `dev` → `qa` → PR to `main` (the user merges). Windows-only work stays inside `windows/`. Android: bump `versionCode`/`versionName` on every shippable change.');
p('');
p('## Where the code is today (summary of the repo audit)');
p('');
p('Seven read-only audits of the repo (2026-11-29) grounded every epic below. The findings that shape the order of work:');
p('');
B.today.forEach(x=>p(`- ${x}`));
p('');
p(`**Critical path:** ${B.critical.join(' → ')}`);
p('');
p('## Milestones');
p('');
for(const m of B.milestones){ const es=B.epics.filter(e=>e.m===m.id);
  p(`### ${m.id} — ${m.t}`); p(''); p(m.goal); p('');
  p(`Epics: ${es.map(e=>`[${e.id}](#${e.id.toLowerCase()}--${e.t.toLowerCase().replace(/[^a-z0-9 -]/g,'').replace(/ /g,'-')}) ${e.t}`).join(' · ')}`); p('');
  p('Exit criteria:'); m.exit.forEach(x=>p(`- ${x}`)); if(m.scenarios) p(`- End-to-end scenarios gated here: ${m.scenarios.join(', ')}`); p(''); }
p('## Epics and issues'); p('');
for(const m of B.milestones){ const es=B.epics.filter(e=>e.m===m.id); if(!es.length) continue;
  for(const e of es){
    p(`### ${e.id} — ${e.t}`); p('');
    p(`**Milestone:** ${m.id} · **Plan directions:** ${e.dirs.join(', ')}${e.builds?` · **Builds on:** ${e.builds}`:''}`); p('');
    if(e.decisions&&e.decisions.length){ p('**Your decisions this builds on** ([DECISIONS.md](DECISIONS.md))'); p(''); e.decisions.forEach(x=>p(`- ${x}`)); p(''); }
    if(e.now&&e.now.length){ p('**In the code today**'); p(''); e.now.forEach(x=>p(`- ${x}`)); p(''); }
    if(e.change&&e.change.length){ p('**Change**'); p(''); p('| Path | Change |'); p('|---|---|'); e.change.forEach(([a,b])=>p(`| \`${a}\` | ${b.replace(/\|/g,'\\|')} |`)); p(''); }
    if(e.add&&e.add.length){ p('**Build new**'); p(''); p('| Path | What |'); p('|---|---|'); e.add.forEach(([a,b])=>p(`| \`${a}\` | ${b.replace(/\|/g,'\\|')} |`)); p(''); }
    if(e.risks_pre){} p('**Issues**'); p(''); p('| # | Issue | Area | Size | Done when |'); p('|---|---|---|---|---|');
    e.issues.forEach((i,k)=>p(`| ${e.id}.${String(k+1).padStart(2,'0')} | ${i[0].replace(/\|/g,'\\|')} | \`${i[1]}\` | ${i[2]} | ${i[3].replace(/\|/g,'\\|')} |`)); p('');
    if(e.risks&&e.risks.length){ p('**Risks and dependencies**'); p(''); e.risks.forEach(x=>p(`- ${x}`)); p(''); }
  } }
p('## Coverage: every plan direction → epics'); p('');
p('| Direction | Epics |'); p('|---|---|');
for(let n=1;n<=41;n++){ const d=String(n).padStart(3,'0'); const es=B.epics.filter(e=>e.dirs.includes(d)).map(e=>e.id); p(`| ${d} | ${es.length?es.join(', '):'**NOT COVERED**'} |`); }
p('');
p('## Global rules → where they are enforced'); p(''); p('| Rule | Epics |'); p('|---|---|'); B.rules.forEach(([r,es])=>p(`| ${r} | ${es.join(', ')} |`)); p('');
p('## End-to-end scenarios → milestone and epics'); p(''); p('| Scenario | Milestone | Epics |'); p('|---|---|---|'); B.e2e.forEach(([n,m,es])=>p(`| ${n} | ${m} | ${es.join(', ')} |`)); p('');
p('## Decisions'); p(''); p('Design decisions are made with the user and recorded in [DECISIONS.md](DECISIONS.md). They are not issues; each epic lists the decisions it builds on.'); p('');
fs.writeFileSync(path.join(__dirname,'IMPLEMENTATION_PLAN.md'), out.join('\n'));
console.log(`wrote IMPLEMENTATION_PLAN.md: ${B.epics.length} epics, ${all.length} issues`);
