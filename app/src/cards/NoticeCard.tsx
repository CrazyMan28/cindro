/**
 * The registry's fallback (S06): a card kind this app doesn't know yet. It says so in plain
 * words, with the card's own title when Core gave one; Detailed adds Copy details (the raw
 * payload) so it can be reported.
 */
import { cards } from "../copy/strings";
import { CopyButton } from "../ui/CopyButton";
import * as s from "./cards.css";

export function NoticeCard({ botName, kind, payload, detail, title }: { botName: string; kind: string; payload: unknown; detail: "simple" | "detailed"; title?: string | undefined }) {
  return (
    <div className={s.notice} data-kind={kind}>
      <span className={s.noticeText}>
        <span>{cards.notice.unknown(botName)}</span>
        {title && <span className={s.noticeTitle}>{title}</span>}
      </span>
      {detail === "detailed" && <CopyButton text={JSON.stringify({ kind, payload }, null, 2)} />}
    </div>
  );
}
