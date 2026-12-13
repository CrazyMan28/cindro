// Bot faces for the simulated prototypes. Geometry from design/face-spec.json.
//   Sim.face(color, body, stateOrExpr, size, opts) -> SafeHTML <svg>
//   Sim.faceFor(botOrId, size, opts)               -> the bot's live face (truthful state, trick, tempo)
// stateOrExpr: a face state (idle, listening, thinking, talking, working, happy, surprised, blocked,
// alert, sleeping, offline, approval, using_tool) or an expression (normal, happy, sleep, wide, look,
// wink, love, dizzy, talk). opts: { ink, shadow (0..1), label, trick, personality, cls, still }.
// Default CSS (blink, state loops, decor, tricks) is injected once; looks may restyle the classes:
// .sim-face [data-state] > .f-react > .f-loop > .f-body, .f-eyes, .f-mouth, .f-orbit, .f-dots, .f-waves,
// .f-zz, .f-badge. Reduced motion (media query or html[data-reduced-motion="on"]) stops every loop.
(function () {
  "use strict";
  const Sim = (window.Sim = window.Sim || {});
  const raw = (s) => (Sim.raw ? Sim.raw(s) : s);

  const BODIES = {
    blob: { path: "M50 15 Q83 13 85 48 Q86 84 50 86 Q15 87 15 50 Q15 16 50 15Z" },
    star: { path: "M50 14 Q57 41 86 52 Q57 63 50 90 Q43 63 14 52 Q43 41 50 14Z" },
    flower: { path: "M50 12 Q62 38 88 34 Q66 52 80 82 Q54 66 24 82 Q36 52 14 34 Q40 38 50 12Z" },
    drop: { path: "M22 52 Q24 26 50 18 Q80 12 84 44 Q86 78 56 86 Q24 90 22 52Z" },
    circle: { circles: [[50, 52, 38]] },
    cloud: { circles: [[34, 56, 22], [56, 42, 25], [68, 62, 21], [46, 68, 20]] },
    clover: { circles: [[50, 30, 19], [72, 52, 19], [50, 74, 19], [28, 52, 19], [50, 52, 22]] },
  };
  const ALIAS = { squircle: "blob", hex: "star", shield: "drop" };
  const TEMPO = { calm: 1.35, zippy: 0.7, curious: 1, dramatic: 0.9, shy: 1.1, bouncy: 0.8, steady: 1.2 };
  const STATES = ["idle", "listening", "thinking", "talking", "working", "happy", "surprised", "blocked", "alert", "sleeping", "offline", "approval", "using_tool"];
  const LABELS = { idle: "Idle", listening: "Listening", thinking: "Thinking", talking: "Talking", working: "Working", happy: "Done", surprised: "Surprised", blocked: "Needs you", alert: "Urgent", sleeping: "Paused", offline: "Offline", approval: "Waiting for approval", using_tool: "Using a tool" };
  const AMBER = "#f59e0b", RED = "#ef4444";

  function exprFor(state, trick) {
    if (trick === "love") return "love";
    if (trick === "dizzy") return "dizzy";
    if (trick === "wink") return "wink";
    if (state === "happy" || trick === "blush") return "happy";
    if (state === "sleeping") return "sleep";
    if (state === "surprised" || state === "alert" || trick === "zoom") return "wide";
    if (state === "thinking") return "look";
    return "normal";
  }
  const arc = (d, ink, w) => `<path d="${d}" stroke="${ink}" stroke-width="${w || 3.6}" fill="none" stroke-linecap="round"/>`;

  // Very light bodies (Cindro's executive face is near-white) get a soft outline so they read on
  // light backgrounds too. Looks can change it with --sim-face-outline (use "transparent" to drop it).
  function light(color) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(color || "")); if (!m) return false;
    const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.82;
  }
  const OUTLINE = 'style="stroke:var(--sim-face-outline, rgba(20,20,30,.28))"';
  function bodySVG(body, color) {
    const b = BODIES[ALIAS[body] || body] || BODIES.blob, edge = light(color);
    if (b.path) return (edge ? `<path d="${b.path}" fill="none" stroke-width="13" stroke-linejoin="round" ${OUTLINE}/>` : "") + `<path d="${b.path}" fill="${color}" stroke="${color}" stroke-width="10" stroke-linejoin="round"/>`;
    return (edge ? b.circles.map((c) => `<circle cx="${c[0]}" cy="${c[1]}" r="${c[2] + 0.75}" fill="none" stroke-width="1.5" ${OUTLINE}/>`).join("") : "") + b.circles.map((c) => `<circle cx="${c[0]}" cy="${c[1]}" r="${c[2]}" fill="${color}"/>`).join("");
  }
  function eyesSVG(expr, ink) {
    const glint = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity=".9"/>`;
    const normalEye = (x, rot, dx, dy) => `<ellipse cx="${x + dx}" cy="${48 + dy}" rx="4.4" ry="7" fill="${ink}" transform="rotate(${rot} ${x + dx} ${48 + dy})"/>` + glint(x + dx - 1.4, 45 + dy, 1.5);
    switch (expr) {
      case "happy": return arc("M36 50 Q41 42 46 50", ink) + arc("M54 50 Q59 42 64 50", ink);
      case "sleep": return arc("M36 49 Q41 53 46 49", ink) + arc("M54 49 Q59 53 64 49", ink);
      case "wide": return `<circle cx="41" cy="48" r="6" fill="${ink}"/><circle cx="59" cy="48" r="6" fill="${ink}"/>` + glint(39, 45.5, 1.8) + glint(57, 45.5, 1.8);
      case "wink": return normalEye(41, -6, 0, 0) + arc("M54 49 Q59 44 64 49", ink);
      case "love": return `<g class="f-hearts"><path d="M41 54 L35 47.5 A3.6 3.6 0 0 1 41 43.5 A3.6 3.6 0 0 1 47 47.5Z" fill="#ff4d6d"/><path d="M59 54 L53 47.5 A3.6 3.6 0 0 1 59 43.5 A3.6 3.6 0 0 1 65 47.5Z" fill="#ff4d6d"/></g>`;
      case "dizzy": return `<g class="f-dizzy"><circle cx="41" cy="48" r="4.5" fill="none" stroke="${ink}" stroke-width="2.2" stroke-dasharray="20"/><circle cx="59" cy="48" r="4.5" fill="none" stroke="${ink}" stroke-width="2.2" stroke-dasharray="20"/></g>`;
      case "look": return normalEye(41, -6, 3.2, -3) + normalEye(59, 6, 3.2, -3);
      default: return normalEye(41, -6, 0, 0) + normalEye(59, 6, 0, 0);
    }
  }
  function mouthSVG(expr, state, ink) {
    if (state === "talking" || expr === "talk") return `<ellipse class="f-mouth" cx="50" cy="61" rx="3.6" ry="2.6" fill="${ink}"/>`;
    if (expr === "wide") return `<ellipse cx="50" cy="62" rx="2.6" ry="3.2" fill="${ink}"/>`;
    if (expr === "sleep" || expr === "look") return "";
    return arc("M45 59 Q50 64 55 59", ink, 2.4);
  }
  function decorSVG(state, color, ink) {
    const at = (r, deg, dr) => { const a = (deg * Math.PI) / 180; return `<circle cx="${(50 + r * Math.sin(a)).toFixed(2)}" cy="${(52 - r * Math.cos(a)).toFixed(2)}" r="${dr}" fill="${color}" stroke="${ink}" stroke-opacity=".35" stroke-width=".8"/>`; };
    switch (state) {
      case "working": return `<g class="f-orbit" opacity=".85">${at(50, 0, 3.4)}${at(50, 100, 2.4)}</g>`;
      case "using_tool": return `<g class="f-orbit f-orbit-tool" opacity=".85">${at(50, 0, 3)}${at(50, 180, 2.4)}</g>`;
      case "thinking": return `<g class="f-dots">${[[80, 16, 3], [88, 8, 3.6], [97, -1, 4.2]].map((d, i) => `<circle style="--d:${i}" cx="${d[0]}" cy="${d[1]}" r="${d[2]}" fill="${color}" stroke="${ink}" stroke-opacity=".35" stroke-width=".8"/>`).join("")}</g>`;
      case "listening": return `<g class="f-waves">${["M92 40 Q98 52 92 64", "M99 34 Q107 52 99 70"].map((d, i) => `<path style="--d:${i}" d="${d}" stroke="${color}" stroke-width="3" fill="none" stroke-linecap="round"/>`).join("")}</g>`;
      case "sleeping": return `<g class="f-zz">${[[78, 20], [86, 10]].map((z, i) => `<text style="--d:${i}" x="${z[0]}" y="${z[1]}" font-size="14" font-weight="700" font-family="system-ui,sans-serif" fill="${color}" stroke="${ink}" stroke-width=".6" paint-order="stroke">z</text>`).join("")}</g>`;
      case "blocked": return badge(7, AMBER, "?", ink);
      case "approval": return badge(6, AMBER, "!", ink);
      case "alert": return badge(7, RED, "!", ink);
      default: return "";
    }
  }
  function badge(r, fill, glyph, ink) {
    return `<g class="f-badge"><circle cx="86" cy="16" r="${r}" fill="${fill}" stroke="${ink}" stroke-width="2"/><text x="86" y="${16 + r * 0.42}" text-anchor="middle" font-size="${r * 1.3}" font-weight="800" font-family="system-ui,sans-serif" fill="#141416">${glyph}</text></g>`;
  }

  function face(color, body, stateOrExpr, size, opts) {
    opts = opts || {};
    if (typeof opts === "string") opts = { ink: opts };
    const isState = STATES.includes(stateOrExpr);
    const state = isState ? stateOrExpr : "idle";
    const expr = isState ? exprFor(state, opts.trick) : (stateOrExpr || "normal");
    const ink = opts.ink || "#141416";
    const sz = size || 64;
    const tempo = TEMPO[opts.personality] || 1;
    const label = opts.label === "" ? "" : opts.label || LABELS[state];
    const shadow = opts.shadow != null ? opts.shadow : 0.22;
    const blush = expr === "happy" || expr === "love" || opts.trick === "blush" ? `<ellipse cx="33" cy="58" rx="5" ry="3" fill="#ff6b9a" opacity=".45"/><ellipse cx="67" cy="58" rx="5" ry="3" fill="#ff6b9a" opacity=".45"/>` : "";
    const brows = state === "blocked" ? arc("M35 38 L45 41", ink, 2.4) + arc("M65 38 L55 41", ink, 2.4) : "";
    const offline = state === "offline" ? ` style="filter:grayscale(1) brightness(.6);opacity:.55"` : "";
    const trick = opts.trick ? ` f-trick-${opts.trick}` : "";
    return raw(`<svg class="sim-face${opts.cls ? " " + opts.cls : ""}${opts.still ? " f-still" : ""}" data-state="${state}" data-expr="${expr}" data-body="${ALIAS[body] || body}" viewBox="-6 -6 112 112" width="${sz}" height="${sz}" style="--tempo:${tempo};overflow:visible;display:block"${label ? ` role="img" aria-label="${String(label).replace(/"/g, "&quot;")}"` : ` aria-hidden="true"`} focusable="false">` +
      (shadow ? `<ellipse class="f-shadow" cx="50" cy="96" rx="26" ry="4.5" fill="#000" opacity="${shadow}"/>` : "") +
      `<g class="f-root"${offline}>` + decorSVG(state, color, ink) +
      `<g class="f-react${trick}"><g class="f-loop"><g class="f-body">${bodySVG(body, color)}` +
      `<ellipse cx="36" cy="28" rx="11" ry="6" fill="#fff" opacity=".22" transform="rotate(-22 36 28)"/>` +
      `<g class="f-eyes">${eyesSVG(expr, ink)}</g>${brows}${mouthSVG(expr, state, ink)}${blush}</g></g></g></g></svg>`);
  }
  face.states = STATES;
  face.labels = LABELS;
  face.bodies = Object.keys(BODIES);
  face.personalities = TEMPO;
  Sim.face = face;

  // The bot's live face: truthful state from the engine, its current tap trick and personality tempo.
  Sim.faceFor = function (botOrId, size, opts) {
    const b = typeof botOrId === "string" ? Sim.sel.bot(botOrId) : botOrId;
    if (!b) return raw("");
    const state = Sim.faceState(b.id);
    const o = Object.assign({ personality: b.personality, label: b.name + ": " + LABELS[state] }, opts || {});
    if (b.rt && b.rt.trick && Date.now() - b.rt.trickAt < 1200) o.trick = b.rt.trick;
    return face(b.color, b.body, (opts && opts.state) || state, size, o);
  };

  // ------------------------------------------------------------------ default face motion CSS
  const L = (name, dur) => `.sim-face[data-state="${name}"] .f-loop{animation:fl-${name} calc(${dur}ms * var(--tempo,1)) cubic-bezier(.42,0,.58,1) infinite}`;
  face.css = `
.sim-face .f-loop,.sim-face .f-react,.sim-face .f-eyes,.sim-face .f-mouth,.sim-face .f-orbit,.sim-face .f-dots circle,.sim-face .f-waves path,.sim-face .f-zz text{transform-box:view-box}
.sim-face .f-loop,.sim-face .f-react{transform-origin:50px 88px}
.sim-face .f-eyes{transform-origin:50px 48px;animation:f-blink calc(4600ms * var(--tempo,1)) infinite}
.sim-face[data-expr="happy"] .f-eyes,.sim-face[data-expr="sleep"] .f-eyes{animation:none}
@keyframes f-blink{0%,95.5%,100%{transform:scaleY(1)}97%{transform:scaleY(.1)}}
.sim-face .f-mouth{transform-origin:50px 61px;animation:f-flap 240ms ease-in-out infinite alternate}
@keyframes f-flap{from{transform:scaleY(.4)}to{transform:scaleY(1.25)}}
.sim-face .f-orbit{transform-origin:50px 52px;animation:f-spin calc(1600ms * var(--tempo,1)) linear infinite}
.sim-face .f-orbit-tool{animation-duration:calc(1850ms * var(--tempo,1))}
@keyframes f-spin{to{transform:rotate(360deg)}}
.sim-face .f-dots circle{animation:f-dot 1000ms cubic-bezier(.25,.1,.25,1) infinite;animation-delay:calc(var(--d) * 180ms)}
@keyframes f-dot{0%,100%{opacity:.15}50%{opacity:1}}
.sim-face .f-waves path{animation:f-wave 1200ms cubic-bezier(0,0,.58,1) infinite;animation-delay:calc(var(--d) * 300ms)}
@keyframes f-wave{0%{opacity:0;transform:translateX(-3px)}40%{opacity:.9}100%{opacity:0;transform:translateX(4px)}}
.sim-face .f-zz text{animation:f-zz 2600ms cubic-bezier(.42,0,1,1) infinite;animation-delay:calc(var(--d) * 1300ms);opacity:0}
@keyframes f-zz{0%{opacity:0;transform:translate(0,0)}30%{opacity:.9}100%{opacity:0;transform:translate(8px,-18px)}}
.sim-face .f-badge{animation:f-pop 300ms cubic-bezier(.3,1.6,.5,1) both;transform-origin:86px 16px;transform-box:view-box}
@keyframes f-pop{from{transform:scale(0)}}
${L("idle", 4200)}
@keyframes fl-idle{50%{transform:scale(1.035,.97)}}
${L("working", 850)}
@keyframes fl-working{50%{transform:translateY(-3.5px) scale(.97,1.035)}}
${L("thinking", 3200)}
@keyframes fl-thinking{50%{transform:translateY(-1px) rotate(-8deg)}}
${L("talking", 440)}
@keyframes fl-talking{50%{transform:scale(1.03,.965)}}
${L("listening", 1800)}
@keyframes fl-listening{50%{transform:translateY(-1.5px) rotate(6deg)}}
.sim-face[data-state="happy"] .f-loop{animation:fl-happy calc(1150ms * var(--tempo,1)) cubic-bezier(.3,1.5,.5,1) infinite}
@keyframes fl-happy{28%{transform:translateY(-7px) scale(.94,1.07)}52%{transform:scale(1.09,.91)}72%{transform:scale(.98,1.02)}}
${L("blocked", 2600)}
@keyframes fl-blocked{78%{transform:none}82%{transform:translateX(-2px) rotate(-3deg)}87%{transform:translateX(2px) rotate(3deg)}92%{transform:translateX(-1px)}}
${L("alert", 450)}
@keyframes fl-alert{25%{transform:translateX(-2.5px) rotate(-4deg)}75%{transform:translateX(2.5px) rotate(4deg)}}
${L("sleeping", 5000)}
@keyframes fl-sleeping{50%{transform:translateY(1px) scale(1.045,.955)}}
.sim-face[data-state="surprised"] .f-loop{animation:fl-surprised 550ms cubic-bezier(.3,1.6,.5,1) 1}
@keyframes fl-surprised{35%{transform:translateY(-6px) scale(1.05)}}
${L("approval", 2400)}
@keyframes fl-approval{50%{transform:translateY(-1px) scale(1.03,.98)}}
${L("using_tool", 1350)}
@keyframes fl-using_tool{28%{transform:translateY(-1.5px) rotate(-3deg)}65%{transform:rotate(2deg)}}
.sim-face .f-trick-hop,.sim-face .f-trick-love,.sim-face .f-trick-blush,.sim-face .f-trick-wink{animation:ft-hop 900ms cubic-bezier(.3,1.35,.5,1)}
.sim-face .f-trick-hop2{animation:ft-hop 550ms cubic-bezier(.3,1.35,.5,1) 2}
@keyframes ft-hop{14%{transform:scale(1.14,.84)}44%{transform:translateY(-17px) scale(.9,1.12)}70%{transform:scale(1.12,.88)}86%{transform:scale(.97,1.03)}}
.sim-face .f-trick-spin{transform-origin:50px 52px;animation:ft-spin 850ms cubic-bezier(.55,0,.25,1)}
@keyframes ft-spin{to{transform:rotate(360deg)}}
.sim-face .f-trick-bigjump{transform-origin:50px 52px;animation:ft-bigjump 1100ms cubic-bezier(.3,1.2,.5,1)}
@keyframes ft-bigjump{12%{transform:scale(1.15,.82)}50%{transform:translateY(-26px) rotate(180deg)}80%{transform:rotate(360deg) scale(1.1,.9)}100%{transform:rotate(360deg)}}
.sim-face .f-trick-wiggle,.sim-face .f-trick-dizzy{animation:ft-wiggle 900ms cubic-bezier(.42,0,.58,1)}
@keyframes ft-wiggle{15%{transform:rotate(-12deg)}35%{transform:rotate(11deg)}55%{transform:rotate(-8deg)}75%{transform:rotate(5deg)}}
.sim-face .f-trick-squish{animation:ft-squish 800ms cubic-bezier(.3,1.5,.5,1)}
@keyframes ft-squish{25%{transform:scale(1.22,.74)}55%{transform:scale(.9,1.12)}80%{transform:scale(1.04,.97)}}
.sim-face .f-trick-zoom{transform-origin:50px 52px;animation:ft-zoom 800ms cubic-bezier(.3,1.6,.5,1)}
@keyframes ft-zoom{40%{transform:scale(1.28)}}
.sim-face .f-trick-tilt{animation:ft-tilt 1100ms cubic-bezier(.3,1.3,.5,1)}
@keyframes ft-tilt{25%,70%{transform:rotate(-16deg)}}
.sim-face .f-trick-nod{animation:ft-nod 900ms ease-in-out}
@keyframes ft-nod{20%,60%{transform:translateY(3px) scale(1.02,.98)}40%,80%{transform:none}}
.sim-face .f-trick-peek{animation:ft-peek 1100ms cubic-bezier(.3,1.2,.5,1)}
@keyframes ft-peek{30%,55%{transform:translateY(14px) scaleY(.78)}}
.sim-face .f-trick-swoon{animation:ft-swoon 1100ms ease-in-out}
@keyframes ft-swoon{35%,65%{transform:translateY(4px) rotate(-24deg)}}
.sim-face.f-still *{animation:none!important}
@media (prefers-reduced-motion: reduce){.sim-face *{animation:none!important}}
html[data-reduced-motion="on"] .sim-face *{animation:none!important}
`;
  function inject() {
    if (typeof document === "undefined" || document.getElementById("sim-face-css")) return;
    const st = document.createElement("style"); st.id = "sim-face-css"; st.textContent = face.css;
    (document.head || document.documentElement).appendChild(st);
  }
  inject();
})();
