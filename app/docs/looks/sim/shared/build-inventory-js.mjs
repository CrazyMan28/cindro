// Turns inventory.json into inventory.js (a plain <script> file), because the prototypes
// run from file:// and inside a sandboxed iframe where fetch() of a JSON file is not possible.
// Run after editing inventory.json:  node app/docs/looks/sim/shared/build-inventory-js.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const inv = JSON.parse(readFileSync(join(here, "inventory.json"), "utf8"));
const line = (o) => JSON.stringify(o);
const list = (arr) => "[\n" + arr.map((x) => "  " + line(x)).join(",\n") + "\n ]";
const out = `// GENERATED from inventory.json by build-inventory-js.mjs. Do not edit by hand.
window.Sim = window.Sim || {};
Sim.inventory = {
 version: ${line(inv.version)},
 generated: ${line(inv.generated)},
 nav: ${line(inv.nav)},
 screens: ${list(inv.screens)},
 overlays: ${list(inv.overlays)},
 flows: ${list(inv.flows)},
 features: ${list(inv.features)}
};
`;
writeFileSync(join(here, "inventory.js"), out);
console.log("wrote inventory.js", out.length, "bytes");
