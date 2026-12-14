import { pages } from "../copy/strings";
import { fileSize } from "../screens/chat/threadModel";
import { FileGlyph } from "./FileGlyph";
import * as s from "./cards.css";

/**
 * A file the bot attached: name and size, and the picture for images. Pure: the thread fetches
 * the picture and hands it in as `src`; until it comes, an image keeps its box so nothing jumps.
 */
export function AttachmentCard({ name, mime, size, caption, src }: {
  name: string;
  mime: string;
  size: number | undefined;
  caption: string | undefined;
  src: string | undefined;
}) {
  const image = mime.startsWith("image/");
  return (
    <figure className={s.card} aria-label={name}>
      {image && (src ? <img className={s.image} src={src} alt={caption ?? name} /> : <div className={s.imageBox} data-placeholder="" aria-label={pages.chat.imageLoading} role="img" />)}
      <div className={s.body}>
        {!image && <FileGlyph />}
        <span className={s.file}>
          <span className={s.fileName}>{name}</span>
          {size !== undefined && <span className={s.fileMeta}>{fileSize(size)}</span>}
        </span>
      </div>
      {caption && <figcaption className={s.caption}>{caption}</figcaption>}
    </figure>
  );
}
