import { pages } from "../copy/strings";
import { fileSize } from "../screens/chat/threadModel";
import { FileGlyph } from "./FileGlyph";
import * as s from "./cards.css";

/** A file Core pushed to this chat (`file.offer`): Save fetches and downloads it. */
export function FileOfferCard({ name, size, onSave }: { name: string; size: number | undefined; onSave: () => void }) {
  return (
    <figure className={s.card} aria-label={name}>
      <div className={s.body}>
        <FileGlyph />
        <span className={s.file}>
          <span className={s.fileName}>{name}</span>
          {size !== undefined && <span className={s.fileMeta}>{fileSize(size)}</span>}
        </span>
        <button type="button" className={s.save} onClick={onSave}>{pages.chat.save}</button>
      </div>
    </figure>
  );
}
