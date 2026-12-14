/**
 * Settings › Connected: Accounts and Tools & add-ons (P03), Devices and Coding agents (P04) as
 * sections; the other rows stay ask rows.
 */
import * as y from "../you/you.css";
import { CodingSection } from "../devices/CodingSection";
import { DevicesSection } from "../devices/DevicesSection";
import { AccountsSection } from "./Accounts";
import { ToolsSection } from "./Tools";

export function ConnectedPanel() {
  return (
    <div className={y.sections}>
      <AccountsSection />
      <ToolsSection />
      <DevicesSection />
      <CodingSection />
    </div>
  );
}
