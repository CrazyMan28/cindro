/**
 * The wake's particles (MOTION §2): one canvas, one rAF loop that stops when every particle is
 * gone. With no 2D context (tests, a GPU-less webview) it draws nothing and stops at once.
 */
import { useEffect, useRef } from "react";
import { alive, burst, step } from "./particles";
import * as s from "./wake.css";

export function WakeParticles({ color }: { color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d") ?? null;
    if (!canvas || !ctx || typeof requestAnimationFrame !== "function") return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = canvas.clientWidth * ratio;
    canvas.height = canvas.clientHeight * ratio;
    ctx.scale(ratio, ratio);
    let ps = burst({ x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 });
    let last = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      ps = step(ps, now - last);
      last = now;
      ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
      ctx.fillStyle = color;
      for (const p of ps) {
        ctx.globalAlpha = p.life;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      if (alive(ps)) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); };
  }, [color]);
  return <canvas ref={ref} className={s.particles} data-testid="wake-particles" aria-hidden="true" />;
}
