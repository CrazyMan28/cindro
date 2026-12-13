import { ui } from "../copy/strings";
import * as s from "./ui.css";

/** Footer of every Settings panel: closes Settings and pre-fills the executive's composer. */
export function AskCindro({ panel, onAsk }: { panel: string; onAsk: (prefill: string) => void }) {
  return (
    <button type="button" className={s.link} onClick={() => { onAsk(ui.askCindroPrefill(panel)); }}>
      {ui.askCindro}
    </button>
  );
}
