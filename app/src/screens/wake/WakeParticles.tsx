/**
 * The wake's one canvas (MOTION §2: particles, glow and the wake sequence are one canvas layer,
 * one rAF loop that stops when nothing plays). It sits behind the face: the glow swells and
 * settles around it, and the particles start on its rim and fly out past it, drawn additively so
 * they glow on the dark. The colour is read from a ref, so a late boot reply never restarts the
 * burst. With no 2D context (tests, a GPU-less webview) it draws nothing and stops at once.
 */
import { useEffect, useRef } from "react";
import { tokens } from "../../design/tokens";
import { alive, burst, glowAt, glowSettled, step } from "./particles";
import * as s from "./wake.css";

const RIM = tokens.size.wakeFace / 2 - tokens.size.wakeRimInset;
const GLOW_R = tokens.size.wakeGlow / 2;

export function WakeParticles({ color }: { color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const colour = useRef(color);
  useEffect(() => { colour.current = color; });
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d") ?? null;
    if (!canvas || !ctx || typeof requestAnimationFrame !== "function") return;
    const ratio = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    ctx.scale(ratio, ratio);
    const cx = w / 2;
    const cy = h / 2;
    let ps = burst({ x: cx, y: cy }, Math.random, RIM);
    const start = performance.now();
    let last = start;
    let frame = 0;
    const draw = (now: number) => {
      ps = step(ps, now - last);
      last = now;
      const t = now - start;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = "source-over";
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, GLOW_R);
      glow.addColorStop(0, colour.current);
      glow.addColorStop(1, "transparent");
      ctx.globalAlpha = glowAt(t);
      ctx.fillStyle = glow;
      ctx.fillRect(cx - GLOW_R, cy - GLOW_R, GLOW_R * 2, GLOW_R * 2);
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = colour.current;
      for (const p of ps) {
        ctx.globalAlpha = p.life;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      // The last frame (the resting glow) stays on the canvas once nothing moves.
      if (alive(ps) || !glowSettled(t)) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); };
  }, []);
  return <canvas ref={ref} className={s.particles} data-testid="wake-particles" aria-hidden="true" />;
}
