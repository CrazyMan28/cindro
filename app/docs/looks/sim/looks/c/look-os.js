// Look C · Studio: the OS around the app. The Android home screen (bot face widget, live card widgets in
// four sizes, saved previews, the "Add widget" pin flow) and the Windows desktop behind the Cindro window.
(function () {
  "use strict";
  const Sim = window.Sim, C = Sim.C, esc = Sim.esc, I = C.I;
  const SIZES = { "1x1": "Small", "2x1": "Wide", "2x2": "Square", "4x2": "Large" };

  // ------------------------------------------------------------------ Android home screen
  function anHome(ctx) {
    const s = ctx.state, b = ctx.sel.bot("cindro");
    const offline = s.conn.state !== "online", locked = s.phone.locked;
    const cards = s.liveCards.filter((c) => c.onPhone || c.onHome);
    const adding = C.view(ctx, "cAddWidget", false);
    const act = ctx.sel.activity("cindro");
    const faceW = '<button type="button" class="cs-hw cs-hw-face' + (offline ? " off" : "") + '" ' + C.toneAttr(b) + " " + ctx.act("app.open", { screen: "chat", params: { bot: "cindro" } }) + ' data-feature="C.bot-face-widget">' +
      '<span class="cs-hw-f">' + Sim.face(b.color, b.body, offline ? "offline" : Sim.faceState("cindro"), 70, { shadow: 0 }) + "</span><span><b>Cindro</b><span>" + esc(offline ? "Can't reach your PC · showing old news" : act.text) + "</span></span></button>";
    const card = (c, i) => {
      const cb = ctx.sel.bot(c.bot) || b, size = c.size || "2x2";
      const age = ctx.now - (c.updatedAt || ctx.now);
      return '<div class="cs-hw cs-hw-card cs-hw-' + esc(size) + '" data-key="hw-' + esc(c.id) + '" ' + C.toneAttr(cb) + ' style="--d:' + i + '">' +
        '<button type="button" class="cs-hw-hit" ' + ctx.act("app.open", { screen: "chat", params: { bot: c.bot || "cindro" } }) + ' data-feature="C.live-widgets-home C.launcher-preview-widget">' +
        '<span class="cs-hw-top">' + C.face(ctx, cb, 22) + "<small>" + esc(c.title) + "</small></span>" + (size === "1x1" ? "" : '<b class="cs-hw-v">' + esc(c.value || "") + "</b>") + (size === "2x2" || size === "4x2" ? "<span>" + esc(c.sub || "") + "</span>" : "") +
        '<em class="' + (age > 30 * 60000 || offline ? "stale" : "") + '">' + (offline ? "Last known · " : "Updated ") + esc(ctx.fmt.ago(c.updatedAt || ctx.now)) + "</em></button>" +
        '<span class="cs-hw-tools"><button type="button" aria-label="Change size of ' + esc(c.title) + ', now ' + esc(SIZES[size] || size) + '" ' + ctx.act("widget.size", { id: c.id }) + ">" + I("expand", 14) + "</button>" +
        '<button type="button" aria-label="Remove ' + esc(c.title) + ' from the home screen" ' + ctx.act("widget.remove", { id: c.id }) + ">" + I("x", 14) + "</button></span></div>";
    };
    const wiped = s.phone.previewsWiped ? '<div class="cs-hw cs-hw-wiped">' + I("eye-off", 20) + "<span>Previews were wiped when this phone was unpaired</span></div>" : "";
    const lockedNote = locked ? '<div class="cs-hw cs-hw-wiped">' + I("lock", 18) + "<span>Locked · widgets don't refresh until you unlock</span></div>" : "";
    const spare = s.liveCards.filter((c) => !c.onPhone && !c.onHome);
    const picker = adding ? '<div class="cs-addw" role="dialog" aria-label="Add a widget"><div class="cs-addw-h"><b>Add a Cindro widget</b>' + C.ibtn("x", "Close", ctx.act("ui.tab", { key: "cAddWidget", value: false }), "cs-ib-sm") + "</div>" +
      (spare.length ? spare.map((c) => C.row({ key: "aw-" + c.id, lead: C.faceId(ctx, c.bot, 30), title: esc(c.title), sub: esc(c.value || ""), right: C.btn("Add", ctx.act("widget.add", { id: c.id, size: "2x1" }) + " " + ctx.act("ui.tab", { key: "cAddWidget", value: false }), { kind: "white", sm: true }) })).join("") : '<p class="cs-small cs-muted">Every card is already on your home screen.</p>') + "</div>" : "";
    const apps = [["Cindro", "sparkle", ctx.act("app.open")], ["Phone", "call", ""], ["Messages", "message", ""], ["Chrome", "globe", ""], ["Camera", "camera", ""], ["Settings", "settings", ""]];
    return '<div class="cs-launch" ' + C.feat(ctx) + '><div class="cs-launch-wall" aria-hidden="true"></div>' +
      '<div class="cs-launch-time">' + esc(ctx.fmt.clock(s.clock.now)) + '<small>' + esc(ctx.fmt.longDay(s.clock.now)) + "</small></div>" +
      '<div class="cs-hgrid">' + faceW + (wiped || lockedNote || cards.map(card).join("")) + "</div>" +
      '<button type="button" class="cs-addwbtn" ' + ctx.act("ui.tab", { key: "cAddWidget", value: !adding }) + ' aria-expanded="' + !!adding + '">' + I("plus", 16) + "Add widget</button>" + picker +
      '<div class="cs-dockapps">' + apps.map((a) => a[2] ? '<button type="button" class="cs-appic" ' + a[2] + ' data-feature="C.deep-links"><span class="cs-appic-i cs-appic-c">' + I(a[1], 24) + "</span>" + esc(a[0]) + "</button>" : '<span class="cs-appic cs-appic-off"><span class="cs-appic-i">' + I(a[1], 24) + "</span>" + esc(a[0]) + "</span>").join("") + "</div></div>";
  }

  // ------------------------------------------------------------------ Windows desktop
  function winDesktop(ctx) {
    const s = ctx.state, d = s.driving, b = ctx.sel.bot(d.bot) || ctx.sel.bot("pilot");
    const lines = ["Shopping list", "- milk", "- coffee beans", "- batteries (AA)"].slice(0, 1 + Math.min(3, d.active ? d.step || 1 : 3));
    const icons = [["Recycle Bin", "trash"], ["Notepad", "note"], ["Chrome", "globe"]];
    const top = ctx.sel.activity("cindro");
    return '<div class="cs-desktop">' + '<div class="cs-deskicons">' + icons.map((i) => '<span class="cs-deskicon">' + I(i[1], 28) + "<span>" + i[0] + "</span></span>").join("") + "</div>" +
      '<div class="cs-notepad' + (d.active ? " driven" : "") + '" style="--c:' + esc(b.color) + '"><div class="cs-notepad-bar">' + I("note", 14) + "Untitled - Notepad" + (d.active ? '<span class="cs-tag cs-tag-amber">' + esc(b.name) + " is typing</span>" : "") + "</div><pre>" + esc(lines.join("\n")) + (d.active ? '<i class="cs-caretb" aria-hidden="true"></i>' : "") + "</pre></div>" +
      (s.win.state !== "shown" ? '<div class="cs-deskhint"><span class="cs-deskhint-f">' + Sim.face("#f4f4f5", "blob", Sim.faceState("cindro"), 40, { shadow: 0 }) + "</span><div><b>Cindro is in the tray</b><span>" + esc(top.text) + "</span></div>" + C.btn("Open Cindro", ctx.act("start.open"), { kind: "white", sm: true }) + "</div>" :
        '<div class="cs-deskhint"><span class="cs-deskhint-f">' + Sim.face("#f4f4f5", "blob", Sim.faceState("cindro"), 40, { shadow: 0 }) + "</span><div><b>This is your desktop</b><span>The Cindro window is hidden while you look here.</span></div>" + C.btn("Back to Cindro", ctx.go("home"), { kind: "white", sm: true }) + (d.active ? "" : C.btn("Let Pilot type in Notepad", ctx.act("driving.demo"), { kind: "glass", sm: true })) + "</div>") + "</div>";
  }

  Sim.extendLook("c", { screens: { "an-home-screen": anHome, "win-desktop": winDesktop } });
})();
