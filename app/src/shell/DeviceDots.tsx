/** The top bar's device dots (S01, FEATURES C.heartbeat-liveness): one labelled dot per paired device. */
import { shell } from "../copy/strings";
import { useDeviceDots } from "../services/status";
import * as s from "./shell.css";

export function DeviceDots() {
  const dots = useDeviceDots();
  if (dots.length === 0) return null;
  return (
    <ul className={s.deviceDots} aria-label={shell.devices}>
      {dots.map((d) => (
        <li
          key={d.id}
          className={d.online ? s.deviceDot.on : s.deviceDot.off}
          aria-label={shell.deviceDot(d.name, d.online)}
          title={shell.deviceDot(d.name, d.online)}
          data-online={String(d.online)}
        />
      ))}
    </ul>
  );
}
