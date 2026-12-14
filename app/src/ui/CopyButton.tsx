import { useEffect, useRef, useState } from "react";
import { ui } from "../copy/strings";
import { ms } from "../design/motion";
import { Button } from "./Button";

type CopyState = "idle" | "copied" | "failed";

/**
 * Copies the full text (even when the screen caps a message at 12k characters). `label` names the
 * button when a card has more than one Copy ("Copy the code").
 */
export function CopyButton({ text, label, className }: { text: string; label?: string; className?: string }) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const settle = (next: CopyState) => {
    setState(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { setState("idle"); }, ms("copied"));
  };

  const words = state === "copied" ? ui.copied : state === "failed" ? ui.copyFailed : ui.copy;
  return (
    <Button
      variant="quiet"
      className={className}
      aria-live="polite"
      aria-label={state === "idle" && label ? label : words}
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => { settle("copied"); },
          () => { settle("failed"); },
        );
      }}
    >
      {words}
    </Button>
  );
}
