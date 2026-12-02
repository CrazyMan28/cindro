// Regenerates desktop/qml/Icons.js from the prototype's ICONS map (same paths on every surface).
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(root, "docs/redesign/prototype/ui-core.js"), "utf8");
const m = src.match(/const ICONS = (\{[\s\S]*?\n\});/);
const ICONS = eval("(" + m[1] + ")");
fs.writeFileSync(path.join(root, "desktop/qml/Icons.js"),
  ".pragma library\n// GENERATED from docs/redesign/prototype/ui-core.js ICONS (E01/M4): the SAME 24x24 line paths\n" +
  "// the prototype draws. Regenerate: node scripts/gen_icons.js\nvar paths = " + JSON.stringify(ICONS, null, 1) +
  ";\nfunction path(name) { return paths[name] || paths.dot3; }\n");
console.log(Object.keys(ICONS).length + " icons");
