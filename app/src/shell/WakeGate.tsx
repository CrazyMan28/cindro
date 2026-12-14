/**
 * The wake gate (S01): with `enabled`, the app opens on the wake (black until `ui.prefs.boot` is
 * known, at most PREFS_WAIT_MS), then shows the frame. `ui.prefs.boot:false` goes straight to
 * the frame. Without `enabled` (tests, deep links) the frame shows at once.
 */
import { type ReactNode, useState } from "react";
import { Wake } from "../screens/wake/Wake";
import { useServices } from "../services/services";
import { useWakeChoice } from "../services/status";
import * as s from "../screens/wake/wake.css";

export function WakeGate({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const { link } = useServices();
  const choice = useWakeChoice(enabled);
  const [done, setDone] = useState(false);
  if (choice === "pending") return <div className={s.root} aria-busy="true" />;
  if (choice === "wake" && !done) return <Wake link={link} onDone={() => { setDone(true); }} />;
  return <>{children}</>;
}
