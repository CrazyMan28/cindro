/**
 * Pick a brain (S11, P.pick-brain-signin, BRIEF §6.5): one tile per provider Core lists, each with
 * Core's own status line. A ready one shows "Ready"; one that isn't still can be picked, and the
 * page then shows its fix (a ChatGPT code, a vault card). Pure: props in, `onPick(id)` out.
 */
import { useRef } from "react";
import { setup } from "../copy/strings";
import type { Provider } from "../protocol/contractA/methods/onboarding";
import { brainName } from "../services/onboarding";
import * as s from "./SetupCard/setup.css";

export function BrainPickerCard({ providers, picked, onPick }: { providers: readonly Provider[]; picked: string | undefined; onPick: (id: string) => void }) {
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  if (providers.length === 0) return <p className={s.why}>{setup.noBrains}</p>;
  const current = Math.max(0, providers.findIndex((p) => p.id === picked));
  const move = (to: number) => {
    const i = (to + providers.length) % providers.length;
    const p = providers[i];
    if (!p) return;
    onPick(p.id);
    tiles.current[i]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={setup.brain} className={s.brains}>
      {providers.map((p, i) => (
        <button
          key={p.id}
          ref={(el) => { tiles.current[i] = el; }}
          type="button"
          role="radio"
          aria-checked={p.id === picked}
          tabIndex={i === current ? 0 : -1}
          className={s.brainTile}
          data-ready={p.available}
          onClick={() => { onPick(p.id); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); move(i + 1); }
            if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); move(i - 1); }
          }}
        >
          <span className={s.brainName}>{brainName(p)}</span>
          <span className={s.brainStatus}>{p.available ? setup.ready : p.status}</span>
        </button>
      ))}
    </div>
  );
}
