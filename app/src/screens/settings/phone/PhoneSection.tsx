/**
 * Settings › Connected › Phone calls (P09): one section that opens short, with folds, one open at
 * a time: Set up calling, Who answers, Phone number, Screening, Texts, Call voice and Phone
 * permissions. Core keeps setting up and the Twilio number on computers, so the phone says to set
 * up calling there instead.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { setupLine, stepsDone, useCallSettings, useSetupState } from "../../../services/phone";
import { useServices } from "../../../services/services";
import * as c from "../connected/connected.css";
import { Fold } from "../safety/parts";
import * as y from "../you/you.css";
import { CallsSetup } from "./CallsSetup";
import { CallVoiceFold } from "./CallVoice";
import { PhoneNumberFold } from "./PhoneNumber";
import { PhonePermissionsFold } from "./PhonePermissions";
import { ScreeningFold } from "./Screening";
import { TextsFold } from "./Texts";
import { WhoAnswersFold } from "./WhoAnswers";

type FoldId = "setup" | "who" | "number" | "screening" | "texts" | "voice" | "perms";

export function PhoneSection() {
  const { link } = useServices();
  const client = useQueryClient();
  const phone = link?.role === "phone";
  const [open, setOpen] = useState(false);
  const [fold, setFold] = useState<FoldId | undefined>(undefined);
  const setup = useSetupState(!phone);
  const settings = useCallSettings();
  const toggle = (id: FoldId) => () => { setFold((f) => (f === id ? undefined : id)); };
  const answer = settings.data?.answer_calls ?? true;

  let line: string | undefined;
  if (phone) {
    if (settings.data) line = settings.data.configured ? copy.readyLine(answer) : copy.notSetUpShort;
  } else if (setup.data) {
    line = setup.data.ready ? copy.readyLine(answer) : copy.notSetUp(stepsDone(setup.data.steps), setup.data.steps.length);
  }

  return (
    <Fold row="calls" title={copy.title} line={line} open={open} onToggle={() => { setOpen((o) => !o); }} onRetry={() => { void client.invalidateQueries({ queryKey: qk.phoneSet() }); void client.invalidateQueries({ queryKey: qk.phoneSettings() }); }}>
      <div className={y.sections}>
        {phone ? (
          <p className={c.hint}>{copy.onComputer}</p>
        ) : (
          <Fold row="calls-setup" title={copy.setup.title} line={setupLine(setup.data?.steps, setup.data?.ready)} open={fold === "setup"} onToggle={toggle("setup")} onRetry={() => { void client.invalidateQueries({ queryKey: qk.phoneSetup() }); }}>
            <CallsSetup />
          </Fold>
        )}
        <WhoAnswersFold open={fold === "who"} onToggle={toggle("who")} />
        {!phone && <PhoneNumberFold open={fold === "number"} onToggle={toggle("number")} />}
        <ScreeningFold open={fold === "screening"} onToggle={toggle("screening")} />
        <TextsFold open={fold === "texts"} onToggle={toggle("texts")} />
        <CallVoiceFold open={fold === "voice"} onToggle={toggle("voice")} />
        <PhonePermissionsFold open={fold === "perms"} onToggle={toggle("perms")} />
      </div>
    </Fold>
  );
}
