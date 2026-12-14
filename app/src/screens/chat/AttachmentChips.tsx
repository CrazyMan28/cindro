/** The images waiting to go with the next message (S05): a tag each, with Remove. */
import { pages } from "../../copy/strings";
import type { PreparedImage } from "../../services/images";
import * as s from "./chat.css";

export function AttachmentChips({ images, onRemove }: { images: readonly PreparedImage[]; onRemove: (index: number) => void }) {
  if (images.length === 0) return null;
  const t = pages.chat.composer;
  return (
    <ul className={s.attach}>
      {images.map((img, i) => (
        <li key={`${String(i)}:${img.name}`} className={s.attachTag}>
          <span className={s.attachName}>{img.name}</span>
          <button type="button" className={s.attachRemove} aria-label={t.remove(img.name)} onClick={() => { onRemove(i); }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </li>
      ))}
    </ul>
  );
}
