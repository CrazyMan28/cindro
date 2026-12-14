import { fileSize } from "../screens/chat/thread";
import { useAttachmentImage } from "../services/chat";
import * as s from "./cards.css";

/** A file the bot attached: name and size, the picture itself for images Core can serve. */
export function AttachmentCard({ sessionId, fileId, name, mime, size, caption }: {
  sessionId: string | undefined;
  fileId: string;
  name: string;
  mime: string;
  size: number | undefined;
  caption: string | undefined;
}) {
  const src = useAttachmentImage(sessionId, fileId, mime.startsWith("image/"));
  return (
    <figure className={s.card} aria-label={name}>
      {src && <img className={s.image} src={src} alt={caption ?? name} />}
      <div className={s.body}>
        <span className={s.file}>
          <span className={s.fileName}>{name}</span>
          {size !== undefined && <span className={s.fileMeta}>{fileSize(size)}</span>}
        </span>
      </div>
      {caption && <figcaption className={s.caption}>{caption}</figcaption>}
    </figure>
  );
}
