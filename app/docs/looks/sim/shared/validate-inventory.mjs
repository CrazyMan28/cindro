// Validates inventory.json against FEATURES.md.
// Run: node app/docs/looks/sim/shared/validate-inventory.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const features = fs.readFileSync(path.join(here, '../../../FEATURES.md'), 'utf8');
const inv = JSON.parse(fs.readFileSync(path.join(here, 'inventory.json'), 'utf8'));
const errors = [];

const want = [];
for (const line of features.split('\n')) {
  const m = line.match(/^- \[ \] \*\*(X\d+|[ACNPM]\.[a-z0-9-]+)/);
  if (m) want.push(m[1]);
}

const places = new Map();
for (const kind of ['screens', 'overlays', 'flows']) {
  for (const s of inv[kind] || []) {
    if (places.has(s.id)) errors.push(`duplicate id ${s.id}`);
    places.set(s.id, kind);
    if (!/^[a-z0-9-]+$/.test(s.id)) errors.push(`bad id ${s.id}`);
  }
}

const counts = {};
for (const f of inv.features) counts[f.id] = (counts[f.id] || 0) + 1;
for (const id of want) if (counts[id] !== 1) errors.push(`feature ${id} appears ${counts[id] || 0} times`);
for (const id of Object.keys(counts)) if (!want.includes(id)) errors.push(`unknown feature ${id}`);
for (const f of inv.features) {
  if (!f.where || !places.has(f.where.screen)) errors.push(`feature ${f.id}: where.screen "${f.where && f.where.screen}" does not exist`);
  if (!f.where || !f.where.how) errors.push(`feature ${f.id}: missing how`);
}
for (const kind of ['screens', 'overlays', 'flows'])
  for (const s of inv[kind]) for (const fid of s.features || []) if (!want.includes(fid)) errors.push(`${s.id} lists unknown feature ${fid}`);

const unreferenced = [...places.keys()].filter(id => places.get(id) !== 'flows' && !inv.features.some(f => f.where.screen === id));

console.log(`FEATURES.md ids: ${want.length}`);
console.log(`screens ${inv.screens.length} · overlays ${inv.overlays.length} · flows ${inv.flows.length} · features ${inv.features.length}`);
console.log(`mapped features: ${inv.features.filter(f => places.has(f.where.screen)).length}/${want.length}`);
if (unreferenced.length) console.log(`views with no feature pointing at them (they still list features): ${unreferenced.join(', ')}`);
if (errors.length) { console.error('ERRORS:\n' + errors.join('\n')); process.exit(1); }
console.log('OK');
