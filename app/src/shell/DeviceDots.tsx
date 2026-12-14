/**
 * The top bar's devices (S01, FEATURES C.heartbeat-liveness): a device glyph and one dot per
 * paired device, offline as a hollow ring, in one group beside the connection. The group opens a
 * list naming each device. Nothing while the link is down: no stale "online".
 */
import { useRef, useState } from "react";
import { shell } from "../copy/strings";
import { useDeviceDots } from "../services/status";
import { ICON_STROKE, icons } from "../ui/icons";
import * as s from "./shell.css";
import { StatusPopover } from "./StatusPopover";

export function DeviceDots() {
  const dots = useDeviceDots();
  const [open, setOpen] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  if (dots.length === 0) return null;
  const online = dots.filter((d) => d.online).length;
  const Icon = icons.devices;
  const toggle = () => { setOpen((o) => !o); };
  return (
    <>
      {/* The whole group is the target; the glyph is its button for the keyboard. */}
      <div ref={group} className={s.deviceGroup} data-device-group="" onClick={toggle}>
        <button
          ref={button}
          type="button"
          className={s.deviceButton}
          aria-label={shell.devicesOpen(online, dots.length)}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
        >
          <Icon className={s.deviceIcon} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
        <ul className={s.deviceDots} aria-label={shell.devices}>
          {dots.map((d) => (
            <li key={d.id} className={d.online ? s.deviceDot.on : s.deviceDot.off} aria-label={shell.deviceDot(d.name, d.online)} data-online={String(d.online)} />
          ))}
        </ul>
      </div>
      <StatusPopover open={open} anchor={group} from={button} label={shell.devices} onClose={() => { setOpen(false); }}>
        <ul className={s.deviceList}>
          {dots.map((d) => (
            <li key={d.id} className={s.deviceRow}>
              <span className={d.online ? s.deviceDot.on : s.deviceDot.off} aria-hidden="true" />
              {shell.deviceDot(d.name, d.online)}
            </li>
          ))}
        </ul>
      </StatusPopover>
    </>
  );
}
