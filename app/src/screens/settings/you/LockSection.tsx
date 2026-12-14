/**
 * Lock (P01, `auth_lock_enabled`): asking for your phone and fingerprint to open Cindro. Turning
 * it off weakens security, so Core holds it for a second OK (X5); turning it on applies at once.
 */
import { settings, you as t } from "../../../copy/strings";
import { useSecurityToggle } from "../../../services/settings";
import { Toggle3 } from "../../../ui/Toggle3";
import { Section } from "./Section";
import * as s from "./you.css";

export function LockSection() {
  const lock = useSecurityToggle("auth_lock_enabled");
  return (
    <Section row="lock" title={settings.rows.lock.label}>
      {lock.value ? (
        <Toggle3 label={t.lockToggle} value={lock.value} onChange={lock.set} />
      ) : null}
      <p className={s.note}>{t.lockWhy}</p>
      {lock.note?.kind === "pin" && (
        <p className={s.note} role="status">
          {settings.needsPin}
        </p>
      )}
      {lock.note?.kind === "refused" && (
        <p className={s.refusal} role="status">
          {settings.unchanged(lock.note.why)}
        </p>
      )}
      {lock.note?.kind === "error" && (
        <p className={s.refusal} role="status">
          {lock.note.why}
        </p>
      )}
    </Section>
  );
}
