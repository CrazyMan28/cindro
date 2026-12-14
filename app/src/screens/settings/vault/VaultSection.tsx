/**
 * Settings › Safety › Vault (P07): one section with folds, one open at a time: Keys, Sign-ins,
 * Passwords, Recovery PIN and More. Core keeps passwords and browser profiles on computers only,
 * so the phone shows the first, second and fourth. The line says how many keys and who is
 * signed in, from Core's health check (it asks no service's account while the Vault is shut).
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { vault as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { useServices } from "../../../services/services";
import { useCoreSettings } from "../../../services/settings";
import { signedInNames, useHealth } from "../../../services/vault";
import { Fold } from "../safety/parts";
import { KeysFold } from "./Keys";
import { MoreFold } from "./More";
import { PasswordsFold } from "./Passwords";
import { PinFold } from "./Pin";
import { SignInsFold } from "./SignIns";
import * as v from "./vault.css";

export type FoldId = "keys" | "signIns" | "passwords" | "pin" | "more";

export function VaultSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { link } = useServices();
  const client = useQueryClient();
  const settings = useCoreSettings();
  const health = useHealth();
  const [fold, setFold] = useState<FoldId | undefined>(undefined);
  const phone = link?.role === "phone";
  const toggle = (id: FoldId) => () => { setFold((f) => (f === id ? undefined : id)); };

  const keys = settings.data?.api_keys_set;
  let line: string | undefined;
  if (keys && (health.data || health.isError)) {
    const saved = Object.values(keys).filter(Boolean).length;
    line = copy.line(saved, health.data ? copy.signedIn(signedInNames(health.data)) : "");
  } else if (settings.isError) line = copy.cantRead;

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
      <div className={v.scope}>
        <div className={v.folds}>
          <KeysFold open={fold === "keys"} onToggle={toggle("keys")} />
          <SignInsFold open={fold === "signIns"} onToggle={toggle("signIns")} />
          {!phone && <PasswordsFold open={fold === "passwords"} onToggle={toggle("passwords")} />}
          <PinFold open={fold === "pin"} onToggle={toggle("pin")} />
          {!phone && <MoreFold open={fold === "more"} onToggle={toggle("more")} onOpenPin={() => { setFold("pin"); }} />}
        </div>
      </div>
    </Fold>
  );
}
