/**
 * A setup card on its way (S11): the card's outline in its own slot, shown only after
 * `skeletonDelay` (a CSS delay, no timer), filled in place when Core describes the card.
 */
import { setup } from "../../copy/strings";
import * as s from "./setup.css";

export function GhostSetupCard() {
  return (
    <div className={s.ghost} aria-label={setup.card.coming} aria-busy="true" data-testid="setup-card-ghost">
      <span className={s.ghostHead} />
      <span className={s.ghostLine} />
      <span className={s.ghostLineShort} />
    </div>
  );
}
