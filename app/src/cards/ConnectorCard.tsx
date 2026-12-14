/**
 * An account to connect (S11, P.connector-cards): the service, what for, and what the bot may do
 * there. Read is always on (a fixed tag); Write is one toggle that starts off, so Connect asks only
 * for what is on (Gmail's Write is `gmail_compose`, reply drafts). `writable={false}` hides Write
 * where the connection can't ask for it yet. Pure: props in, `onConnect(services)` out.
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

export function ConnectorCard({ service, purpose, botName = setup.cindro, botColor = tokens.botPalette[0], botBody = "blob", glow = false, writable = true, busy = false, error, onConnect, onSkip }: {
  service: string;
  purpose?: string;
  botName?: string;
  botColor?: string;
  botBody?: string;
  glow?: boolean;
  /** Whether this connection can ask for Write yet (N06 brings the scoped sign-in). */
  writable?: boolean;
  busy?: boolean;
  error?: string;
  onConnect: (services: string[]) => void;
  onSkip: () => void;
}) {
  const [write, setWrite] = useState(false);
  const headId = useId();
  const legendId = useId();
  const name = serviceName(service);
  const writeScope = writable ? WRITE_SCOPE[service] : undefined;
  const label = t.connect(name);
  return (
    <section className={s.card} aria-labelledby={headId} aria-busy={busy}>
      <header className={s.head}>
        <span className={s.faceWrap} data-waiting={glow && !busy}>
          <Face name={botName} body={botBody} color={botColor} state="idle" size={tokens.size.faceRow} />
        </span>
        <div className={s.titles}>
          <h3 id={headId} className={s.title}>{label}</h3>
          {purpose && <p className={s.why}>{purpose}</p>}
        </div>
      </header>
      <div role="group" aria-labelledby={legendId} className={s.scopes}>
        <span id={legendId} className={s.srOnly}>{t.scopes(botName, name)}</span>
        <span className={s.fixedScope}><span aria-hidden="true">{setup.marks.done}</span><span>{t.read}</span></span>
        {writeScope && (
          <button type="button" className={s.scopeToggle} aria-pressed={write} disabled={busy} onClick={() => { setWrite((w) => !w); }}>
            {t.write}
          </button>
        )}
      </div>
      {error && <p role="alert" className={s.error}>{error}</p>}
      <div className={s.actions}>
        <button type="button" className={s.main} disabled={busy} onClick={() => { onConnect(write && writeScope ? [service, writeScope] : [service]); }}>{label}</button>
        <button type="button" className={s.quiet} disabled={busy} onClick={onSkip}>{setup.skip}</button>
      </div>
    </section>
  );
}
