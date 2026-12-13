import { type ReactNode, useId, useState } from "react";
import { ui } from "../copy/strings";
import { Button, type ButtonVariant } from "./Button";
import * as s from "./ui.css";

export interface CommitButtonProps {
  /** What pressing commits, computed from the store, e.g. "stop 3 tasks, pause 2 routines". */
  effect: string;
  onClick: () => void;
  variant?: ButtonVariant;
  /** Compact layouts show the effect line all the time. */
  inline?: boolean;
  disabled?: boolean;
  children: ReactNode;
}

export function CommitButton({ effect, onClick, variant = "primary", inline = false, disabled, children }: CommitButtonProps) {
  const id = useId();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const shown = inline || hovered || focused;
  return (
    <span className={s.stack}>
      <Button
        variant={variant}
        onClick={onClick}
        disabled={disabled}
        aria-describedby={id}
        onFocus={() => { setFocused(true); }}
        onBlur={() => { setFocused(false); }}
        onPointerEnter={() => { setHovered(true); }}
        onPointerLeave={() => { setHovered(false); }}
      >
        {children}
      </Button>
      <span id={id} className={s.effect} hidden={!shown}>
        {ui.thisWill(effect)}
      </span>
    </span>
  );
}
