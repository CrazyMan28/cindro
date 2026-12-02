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
console.log("chat projection checks passed");
