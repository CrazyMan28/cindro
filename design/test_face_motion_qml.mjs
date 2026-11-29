#!/usr/bin/env node
// Checks that the desktop face motion math (desktop/qml/FaceMotion.js, a QML
// `.pragma library`) reproduces design/face-fixtures.json within 1e-3, so the
// desktop moves exactly like Android and the prototype.
//
//   node design/test_face_motion_qml.mjs
//
// The .pragma line is stripped and the file evaluated as plain JS; its top-level
// functions are then sampled for every loop, trick and reference curve.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "desktop/qml/FaceMotion.js"), "utf8")
  .replace(/^\s*\.pragma\s+library\s*$/m, "")
  .replace(/^\s*\.import\s+"FaceSpec\.js"\s+as\s+FaceSpec\s*$/m, "");
const specSrc = readFileSync(join(root, "desktop/qml/FaceSpec.js"), "utf8")
  .replace(/^\s*\.pragma\s+library\s*$/m, "");
const S = {};
vm.createContext(S);
vm.runInContext(specSrc, S);
const M = { FaceSpec: S };
vm.createContext(M);
vm.runInContext(src, M);

const spec = S.spec;
const fx = JSON.parse(readFileSync(join(root, "design/face-fixtures.json"), "utf8"));
const specJson = JSON.parse(readFileSync(join(root, "design/face-spec.json"), "utf8"));
const TOL = 1e-3;
const PROPS = ["tx", "ty", "sx", "sy", "rot"];
let checked = 0;
const failures = [];

if (JSON.stringify(spec) !== JSON.stringify(specJson))
  failures.push("desktop/qml/FaceSpec.js is stale vs design/face-spec.json (run design/gen_tokens.py)");

function cmp(label, got, want) {
  for (const k of PROPS) {
    checked++;
    if (!(Math.abs(got[k] - want[k]) <= TOL))
      failures.push(`${label}.${k}: got ${got[k]} want ${want[k]}`);
  }
}

// Loops: one play (tempo only stretches time, not the curve of progress).
for (const [name, rows] of Object.entries(fx.loops)) {
  const anim = M.loopAnim(spec, name, 1.0);
  if (!anim) { failures.push(`loop ${name}: no animation`); continue; }
  fx.samples.forEach((p, i) => cmp(`loop ${name} @${p}`, M.sample(anim.curve, anim.frames, p, spec.motionModel.defaults), rows[i]));
  // and through the runtime entry point (repeat 1 → same progress)
  fx.samples.forEach((p, i) => cmp(`loop ${name} at(${p})`, M.at(spec, anim, p), rows[i]));
}
// Tricks: fixtures sample one play of the (resolved `same`) frames with the trick's own curve.
for (const [name, rows] of Object.entries(fx.tricks)) {
  const anim = M.trickAnim(spec, name);
  if (!anim) { failures.push(`trick ${name}: no animation`); continue; }
  fx.samples.forEach((p, i) => cmp(`trick ${name} @${p}`, M.sample(anim.curve, anim.frames, p, spec.motionModel.defaults), rows[i]));
  // repeat N plays the frames N times within N*ms: q = (k + p) / N lands on play k at p
  for (let k = 0; k < anim.repeat; k++)
    fx.samples.forEach((p, i) => {
      if (p === 1 && k < anim.repeat - 1) return; // boundary belongs to the next play
      cmp(`trick ${name} play${k} @${p}`, M.at(spec, anim, (k + p) / anim.repeat), rows[i]);
    });
}
// Reference curves
for (const [name, c] of Object.entries(fx.curves)) {
  c.u.forEach((u, i) => {
    checked++;
    const y = M.cubicBezier(c.curve, u);
    if (!(Math.abs(y - c.y[i]) <= TOL)) failures.push(`curve ${name} @${u}: got ${y} want ${c.y[i]}`);
  });
}
// compose(): pivot stays fixed under pure rotation/scale; translate adds.
{
  const m = M.compose({ tx: 2, ty: -3, rot: 90, sx: 1.5, sy: 0.5 }, [50, 88]);
  const px = m[0] * 50 + m[2] * 88 + m[4], py = m[1] * 50 + m[3] * 88 + m[5];
  checked++;
  if (Math.abs(px - 52) > TOL || Math.abs(py - 85) > TOL) failures.push(`compose pivot: got ${px},${py}`);
}

if (failures.length) {
  console.error(`FAIL: ${failures.length} of ${checked} checks off by > ${TOL}`);
  for (const f of failures.slice(0, 40)) console.error("  " + f);
  process.exit(1);
}
console.log(`OK: FaceMotion.js matches face-fixtures.json — ${checked} checks within ${TOL} ` +
  `(${Object.keys(fx.loops).length} loops, ${Object.keys(fx.tricks).length} tricks, ${Object.keys(fx.curves).length} curves)`);
