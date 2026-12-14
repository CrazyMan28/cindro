/** STOP everything (FEATURES X.stop): a hold, so a stray click never stops work. */
import { shell } from "../copy/strings";
import { useStopEverything } from "../services/services";
import { HoldButton } from "../ui/HoldButton";

export function StopButton() {
  const stop = useStopEverything();
  return (
    <HoldButton tone="stop" onHold={() => { void stop(); }}>
      {shell.stop}
    </HoldButton>
  );
}
