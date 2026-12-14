/**
 * An account to connect (S11, P.connector-cards): the service, what for, and scope ticks. Read
 * starts on and Write starts off, so Connect asks only for what is ticked (Gmail's Write is
 * `gmail_compose`, reply drafts). Pure: props in, `onConnect(services)` out.
 */
import { useId, useState } from "react";
import { setup } from "../copy/strings";
import { tokens } from "../design/tokens";
import { Face } from "../face/Face";
import { serviceName } from "./SetupCard/kinds";
import * as s from "./SetupCard/setup.css";

const t = setup.card;
/** The extra scope Write asks for, by service; a service without one shows Read only. */
const WRITE_SCOPE: Record<string, string> = { gmail: "gmail_compose" };

export function ConnectorCard({ service, purpose, botName = "Cindro", busy = false, error, onConnect, onLater }: {
  service: string;
  purpose?: string;
  botName?: string;
  busy?: boolean;
  error?: string;
  onConnect: (services: string[]) => void;
  onLater: () => void;
}) {
  const [write, setWrite] = useState(false);
  const headId = useId();
  const name = serviceName(service);
  const writeScope = WRITE_SCOPE[service];
  const label = t.connect(name);
  return (
    <section className={s.card} aria-labelledby={headId} aria-busy={busy}>
      <header className={s.head}>
        <span className={s.faceWrap} data-waiting={!busy}>
          <Face name={botName} color={tokens.botPalette[0]} state="idle" size={tokens.size.faceRow} />
        </span>
        <div className={s.titles}>
          <h3 id={headId} className={s.title}>{label}</h3>
          {purpose && <p className={s.why}>{purpose}</p>}
        </div>
      </header>
      <fieldset className={s.ticks}>
        <label className={s.tick}>
          <input type="checkbox" className={s.box} checked readOnly disabled={busy} />
          {t.read}
        </label>
        {writeScope && (
          <label className={s.tick}>
            <input type="checkbox" className={s.box} checked={write} disabled={busy} onChange={(e) => { setWrite(e.target.checked); }} />
            {t.write}
          </label>
        )}
      </fieldset>
      {error && <p role="alert" className={s.error}>{error}</p>}
      <div className={s.actions}>
        <button type="button" className={s.main} disabled={busy} onClick={() => { onConnect(write && writeScope ? [service, writeScope] : [service]); }}>{label}</button>
        <button type="button" className={s.quiet} disabled={busy} onClick={onLater}>{setup.later}</button>
      </div>
    </section>
  );
}
