/**
 * Settings › About (P07): under Core's version, Usage & limits, How much at once, Updates (not on
 * the phone: Core has no update calls there) and Hooks (Core's own computer only), each opening
 * short, one at a time.
 */
import { useState } from "react";
import { useServices } from "../../../services/services";
import * as y from "../you/you.css";
import { CapacitySection } from "./Capacity";
import { HooksSection } from "./Hooks";
import { UpdatesSection } from "./Updates";
import { UsageSection } from "./Usage";

type Open = "usage" | "capacity" | "updates" | "hooks";

export function AboutPanel() {
  const { link } = useServices();
  const role = link?.role ?? "admin";
  const [open, setOpen] = useState<Open | undefined>(undefined);
  const toggle = (id: Open) => () => { setOpen((o) => (o === id ? undefined : id)); };
  return (
    <div className={y.sections}>
      <UsageSection open={open === "usage"} onToggle={toggle("usage")} />
      <CapacitySection open={open === "capacity"} onToggle={toggle("capacity")} />
      {role !== "phone" && <UpdatesSection open={open === "updates"} onToggle={toggle("updates")} />}
      {role !== "phone" && role !== "client" && <HooksSection open={open === "hooks"} onToggle={toggle("hooks")} />}
    </div>
  );
}
