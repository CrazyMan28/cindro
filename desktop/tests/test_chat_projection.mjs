import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../qml/ChatProjection.js", import.meta.url), "utf8")
    .replace(/^\.pragma library\s*/, "");
const context = vm.createContext({});
vm.runInContext(source, context);
assert.equal(context.showInChat("tool", true, false), false);
assert.equal(context.showInChat("tool", false, false), true);
assert.equal(context.showInChat("tool", true, true), true);
assert.equal(context.showInChat("thinking", true, false), false);
for (const kind of ["message", "approval", "question", "chat_card", "attachment", "generated_widget", "diff", "error"])
    assert.equal(context.showInChat(kind, true, false), true);
const rows = Array.from({length: 7}, (_, i) => ({kind: "tool", ok: i !== 6,
    text: JSON.stringify({l: `Step ${i}`, d: i !== 5, i: "secret input", o: "secret output"})}));
const activity = context.recentActivity({count: rows.length, get: i => rows[i]}, 5);
assert.equal(activity.length, 5);
assert.equal(activity[0].label, "Step 2");
assert.equal(activity[3].state, "No result recorded");
assert.equal(activity[4].state, "Failed");
assert.equal(JSON.stringify(activity).includes("secret"), false);
const older = [rows[0], ...Array.from({length: 200}, () => ({kind: "message"}))];
assert.equal(context.recentActivity({count: older.length, get: i => older[i]}, 5).length, 0);
console.log("chat projection checks passed");
