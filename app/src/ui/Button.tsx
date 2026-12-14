import { type ButtonHTMLAttributes, type ReactNode, type Ref, useId } from "react";
import * as s from "./ui.css";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  variant?: ButtonVariant;
  ref?: Ref<HTMLButtonElement>;
  /** A static "what happens next" line under the button. */
  footnote?: string;
  children: ReactNode;
}

export function Button({ variant = "secondary", footnote, children, className, ...rest }: ButtonProps) {
  const id = useId();
  const button = (
    <button
      type="button"
      data-variant={variant}
      className={[s.button[variant], className].filter(Boolean).join(" ")}
      aria-describedby={footnote ? id : undefined}
      {...rest}
    >
      {children}
    </button>
  );
  if (!footnote) return button;
  return (
    <span className={s.stack}>
      {button}
      <span id={id} className={s.footnote}>
        {footnote}
      </span>
    </span>
  );
}
