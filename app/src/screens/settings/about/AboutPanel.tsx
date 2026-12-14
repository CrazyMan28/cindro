/**
 * Settings › About (P07): under Core's version, Usage & limits, Updates (not on the phone: Core
 * has no update calls there) and Advanced, which holds the expert pair: How much at once and Hooks
 * (Core's own computer only). Each opens short, one at a time. About keeps the update going, so
 * opening another section never loses it.
 */
import { useState } from "react";
import { about as copy } from "../../../copy/strings";
import { useUpdates } from "../../../services/about";
import { useServices } from "../../../services/services";
import { Fold } from "../safety/parts";
import * as v from "../vault/vault.css";
import * as y from "../you/you.css";
import { CapacityFold } from "./Capacity";
import { HooksFold } from "./Hooks";
import { UpdatesSection } from "./Updates";
import { UsageSection } from "./Usage";

type Open = "usage" | "updates" | "advanced";
type Inner = "capacity" | "hooks";

export function AboutPanel() {
  const { link } = useServices();
  const role = link?.role ?? "admin";
  const updates = useUpdates();
  const [open, setOpen] = useState<Open | undefined>(undefined);
  const toggle = (id: Open) => () => { setOpen((o) => (o === id ? undefined : id)); };
  return (
    <div className={y.sections}>
      <UsageSection open={open === "usage"} onToggle={toggle("usage")} />
      {role !== "phone" && <UpdatesSection updates={updates} open={open === "updates"} onToggle={toggle("updates")} />}
      <Advanced host={role === "admin"} open={open === "advanced"} onToggle={toggle("advanced")} />
    </div>
  );
}

function Advanced({ host, open, onToggle }: { host: boolean; open: boolean; onToggle: () => void }) {
  const [inner, setInner] = useState<Inner | undefined>(undefined);
  const toggle = (id: Inner) => () => { setInner((o) => (o === id ? undefined : id)); };
  return (
    <Fold row="advanced" title={copy.advanced.title} line={copy.advanced.line(host)} open={open} onToggle={onToggle} onRetry={() => undefined}>
      <div className={v.scope}>
        <div className={v.folds}>
          <CapacityFold open={inner === "capacity"} onToggle={toggle("capacity")} />
          {host && <HooksFold open={inner === "hooks"} onToggle={toggle("hooks")} />}
        </div>
      </div>
    </Fold>
  );
}
