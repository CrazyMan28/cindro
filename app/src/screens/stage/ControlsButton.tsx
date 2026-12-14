/**
 * L02 the Stage's Take the controls / Hand back button, shared by the Computer and Browser views.
 * The Stage holds the controls (`useControls`), so they stay yours while you switch tabs.
 */
import { stageWords as t } from "../../copy/strings";
import type { useControls } from "../../services/stage";
import * as s from "./stage.css";

export type Controls = ReturnType<typeof useControls>;

export function ControlsButton({ held, someoneElse, controls }: { held: boolean; someoneElse: boolean; controls: Controls }) {
  if (held) {
    return (
      <button type="button" className={s.quiet} aria-busy={controls.busy === "giving"} onClick={() => { void controls.handBack(); }}>
        {t.controls.handBack}
      </button>
    );
  }
  const blocked = someoneElse || controls.busy !== undefined;
  return (
    <button
      type="button"
      className={s.primary}
      aria-disabled={blocked}
      aria-busy={controls.busy !== undefined}
      onClick={() => {
        if (blocked) return;
        void controls.take();
      }}
    >
      {t.controls.take}
    </button>
  );
}
