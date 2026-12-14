/**
 * The images waiting to go with the next message (S05): a tag each with the picture, its name
 * and Remove. Tags land (`land`) and leave (`tap`); neighbours slide over (`layout`), and under
 * reduced motion they only fade.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { pages } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import type { PreparedImage } from "../../services/images";
import { useReducedMotion } from "../../shell/useReducedMotion";
import * as s from "./chat.css";

export function AttachmentChips({ images, onRemove }: { images: readonly PreparedImage[]; onRemove: (index: number) => void }) {
  const calm = useReducedMotion();
  if (images.length === 0) return null;
  const t = pages.chat.composer;
  // A stable key per picture (so the right tag leaves), told apart when the same one is added twice.
  const seen = new Map<string, number>();
  const keys = images.map((img) => {
    const base = `${img.name}:${img.b64.slice(-24)}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}:${String(n)}`;
  });
  return (
    <ul className={s.attach}>
      <AnimatePresence>
        {images.map((img, i) => (
          <m.li
            key={keys[i]}
            layout={!calm}
            className={s.attachTag}
            initial={calm ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={calm ? { opacity: 0, transition: motion.fade } : { opacity: 0, scale: 0.9, transition: motion.tap }}
            transition={reduced(motion.land, calm)}
          >
            <img className={s.attachThumb} src={`data:${img.mime};base64,${img.b64}`} alt="" />
            <span className={s.attachName}>{img.name}</span>
            <button type="button" className={s.attachRemove} aria-label={t.remove(img.name)} onClick={() => { onRemove(i); }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </m.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}
