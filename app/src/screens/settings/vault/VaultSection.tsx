/**
 * Settings › Safety › Vault (P07): one section with folds, one open at a time: Keys, Sign-ins,
 * Passwords, Recovery PIN and More. Core keeps passwords and browser profiles on computers only,
 * so the phone shows the first, second and fourth.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { vault as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { useServices } from "../../../services/services";
import { useChatgpt, useKeysSet } from "../../../services/vault";
import * as y from "../you/you.css";
import { Fold } from "../safety/parts";
import { KeysFold } from "./Keys";
import { MoreFold } from "./More";
import { PasswordsFold } from "./Passwords";
import { PinFold } from "./Pin";
import { SignInsFold } from "./SignIns";

export type FoldId = "keys" | "signIns" | "passwords" | "pin" | "more";

export function VaultSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { link } = useServices();
  const client = useQueryClient();
  const keys = useKeysSet();
  const chatgpt = useChatgpt();
  const [fold, setFold] = useState<FoldId | undefined>(undefined);
  const phone = link?.role === "phone";
  const toggle = (id: FoldId) => () => { setFold((f) => (f === id ? undefined : id)); };

  let line: string | undefined;
  // Keys decide when the line shows: a host without Codex can't say who is signed in to ChatGPT.
  if (keys) {
    const saved = Object.values(keys).filter(Boolean).length;
    line = copy.line(saved, chatgpt.data?.signed_in ? copy.signIns.chatgptIn : copy.nobodySignedIn);
  }

  return (
    <Fold
      row="vault"
      title={copy.title}
      line={line}
      open={open}
      onToggle={onToggle}
      onRetry={() => {
        void client.invalidateQueries({ queryKey: qk.coreSettings() });
        void client.invalidateQueries({ queryKey: qk.auth() });
      }}
    >
      <div className={y.sections}>
        <KeysFold open={fold === "keys"} onToggle={toggle("keys")} />
        <SignInsFold open={fold === "signIns"} onToggle={toggle("signIns")} />
        {!phone && <PasswordsFold open={fold === "passwords"} onToggle={toggle("passwords")} />}
        <PinFold open={fold === "pin"} onToggle={toggle("pin")} />
        {!phone && <MoreFold open={fold === "more"} onToggle={toggle("more")} />}
      </div>
    </Fold>
  );
}
