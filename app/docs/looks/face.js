// Bot face for the look mockups: geometry from design/face-spec.json (body, eyes, glint, smile).
// <span data-face="#3b82f6,blob,normal" data-size="96" data-ink="#141416"></span>
(function () {
  const BODIES = {
    blob: "M50 15 Q83 13 85 48 Q86 84 50 86 Q15 87 15 50 Q15 16 50 15Z",
    circle: "M50 14 A36 36 0 1 1 49.9 14Z",
    drop: "M50 10 Q78 44 82 58 Q84 86 50 88 Q16 86 18 58 Q22 44 50 10Z",
    cloud: "M30 80 Q12 78 14 60 Q14 44 30 44 Q30 22 52 20 Q72 20 76 40 Q90 42 88 60 Q88 80 70 80Z",
    flower: "M50 12 Q62 12 64 26 Q78 20 84 34 Q92 46 80 54 Q90 68 78 78 Q66 88 56 80 Q50 92 40 82 Q26 88 20 76 Q10 64 20 54 Q8 44 16 32 Q24 20 36 26 Q38 12 50 12Z",
  };
  const arc = (d, ink, w = 3.6) => `<path d="${d}" stroke="${ink}" stroke-width="${w}" fill="none" stroke-linecap="round"/>`;
  function face(color, body, expr, size, ink, shadow) {
    let eyes;
    if (expr === "happy") eyes = arc("M36 50 Q41 42 46 50", ink) + arc("M54 50 Q59 42 64 50", ink);
    else if (expr === "sleep") eyes = arc("M36 49 Q41 53 46 49", ink) + arc("M54 49 Q59 53 64 49", ink);
    else {
      const dx = expr === "look" ? 3.2 : 0, dy = expr === "look" ? -3 : 0;
      const L = [41 + dx, 48 + dy], R = [59 + dx, 48 + dy];
      eyes = `<g class="eyes" style="transform-origin:50px ${48 + dy}px">
        <ellipse cx="${L[0]}" cy="${L[1]}" rx="${expr === "wide" ? 6 : 4.4}" ry="${expr === "wide" ? 6 : 7}" fill="${ink}" transform="rotate(-6 ${L[0]} ${L[1]})"/>
        <ellipse cx="${R[0]}" cy="${R[1]}" rx="${expr === "wide" ? 6 : 4.4}" ry="${expr === "wide" ? 6 : 7}" fill="${ink}" transform="rotate(6 ${R[0]} ${R[1]})"/>
        <circle cx="${L[0] - 1.4}" cy="${L[1] - 3}" r="1.5" fill="#fff" opacity=".9"/><circle cx="${R[0] - 1.4}" cy="${R[1] - 3}" r="1.5" fill="#fff" opacity=".9"/></g>`;
    }
    const mouth = expr === "talk" ? `<ellipse class="mouth" cx="50" cy="61" rx="3.6" ry="2.6" fill="${ink}"/>`
      : expr === "sleep" || expr === "look" ? "" : arc("M45 59 Q50 64 55 59", ink, 2.4);
    const blush = expr === "happy" ? `<ellipse cx="33" cy="58" rx="5" ry="3" fill="#ff6b9a" opacity=".45"/><ellipse cx="67" cy="58" rx="5" ry="3" fill="#ff6b9a" opacity=".45"/>` : "";
    return `<svg viewBox="-6 -6 112 112" width="${size}" height="${size}" style="overflow:visible;display:block">
      ${shadow ? `<ellipse cx="50" cy="96" rx="26" ry="4.5" fill="#000" opacity="${shadow}"/>` : ""}
      <g class="body"><path d="${BODIES[body] || BODIES.blob}" fill="${color}"/>
      <ellipse cx="36" cy="28" rx="11" ry="6" fill="#fff" opacity=".22" transform="rotate(-22 36 28)"/>
      ${eyes}${mouth}${blush}</g></svg>`;
  }
  document.querySelectorAll("[data-face]").forEach((el, i) => {
    const [color, body = "blob", expr = "normal"] = el.dataset.face.split(",");
    el.innerHTML = face(color, body, expr, +(el.dataset.size || 64), el.dataset.ink || "#141416", el.dataset.shadow || ".22");
    el.style.setProperty("--i", i);
  });
})();
