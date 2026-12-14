/**
 * Settings › Connected › Phone calls (P09): one section that opens short, with folds, one open at
 * a time: Set up calling, Who answers, Phone number, Screening, Texts, Call voice and Phone
 * permissions. Setting up and the Twilio number are Core's computer's, so the phone and a remote
 * client say to set up calling there instead. A refused or held read says so in the line, and the
 * other folds still open.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { onCoreComputer, phoneRefusal, setupLine, stepsDone, useCallSettings, useSetupState } from "../../../services/phone";
import { useServices } from "../../../services/services";
import * as c from "../connected/connected.css";
import { Fold } from "../safety/parts";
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
  const host = onCoreComputer(link?.role);
  const [open, setOpen] = useState(false);
  const [fold, setFold] = useState<FoldId | undefined>(undefined);
  const setup = useSetupState(host);
  const settings = useCallSettings();
  const toggle = (id: FoldId) => () => { setFold((f) => (f === id ? undefined : id)); };
  const goSetup = host ? () => { setFold("setup"); } : undefined;
  const answer = settings.data?.answer_calls ?? true;

  let line: string | undefined;
  let ready = false;
  if (!host) {
    if (settings.data) {
      ready = settings.data.configured;
      line = ready ? copy.readyLine(answer) : copy.notSetUpShort;
    } else if (settings.error) line = phoneRefusal(settings.error);
  } else if (setup.data) {
    ready = setup.data.ready;
    line = ready ? copy.readyLine(answer) : copy.notSetUp(stepsDone(setup.data.steps), setup.data.steps.length);
  } else if (setup.error) line = phoneRefusal(setup.error);

  return (
    <Fold
      row="calls"
      title={copy.title}
      line={line}
      tone={line !== undefined && !ready ? "needs" : undefined}
      open={open}
      onToggle={() => { setOpen((o) => !o); }}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.phoneSet() }); void client.invalidateQueries({ queryKey: qk.phoneSettings() }); }}
    >
      <div>
        {host ? (
          <Fold
            variant="inner"
            row="calls-setup"
            title={copy.setup.title}
            line={setupLine(setup.data?.steps, setup.data?.ready) ?? (setup.error ? phoneRefusal(setup.error) : undefined)}
            open={fold === "setup"}
            onToggle={toggle("setup")}
            onRetry={() => { void client.invalidateQueries({ queryKey: qk.phoneSetup() }); }}
          >
            <CallsSetup />
          </Fold>
        ) : (
          <p className={c.hint}>{link?.role === "phone" ? copy.onComputer : copy.onCore}</p>
        )}
        <WhoAnswersFold open={fold === "who"} onToggle={toggle("who")} onGoSetup={goSetup} />
        {host && <PhoneNumberFold open={fold === "number"} onToggle={toggle("number")} />}
        <ScreeningFold open={fold === "screening"} onToggle={toggle("screening")} onGoSetup={goSetup} />
        <TextsFold open={fold === "texts"} onToggle={toggle("texts")} onGoSetup={goSetup} />
        <CallVoiceFold open={fold === "voice"} onToggle={toggle("voice")} onGoSetup={goSetup} />
        <PhonePermissionsFold open={fold === "perms"} onToggle={toggle("perms")} />
      </div>
    </Fold>
  );
}
