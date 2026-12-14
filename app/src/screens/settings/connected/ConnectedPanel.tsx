/**
 * Settings › Connected: Accounts and Tools & add-ons (P03), Devices and Coding agents (P04),
 * Folders and Remote machines (P05) and Phone calls (P09) as sections.
 */
import * as y from "../you/you.css";
import { CodingSection } from "../devices/CodingSection";
import { DevicesSection } from "../devices/DevicesSection";
import { FoldersSection } from "../folders/FoldersSection";
import { MachinesSection } from "../machines/MachinesSection";
import { PhoneSection } from "../phone/PhoneSection";
import { AccountsSection } from "./Accounts";
import { ToolsSection } from "./Tools";

export function ConnectedPanel() {
  return (
    <div className={y.sections}>
      <AccountsSection />
      <ToolsSection />
      <DevicesSection />
      <CodingSection />
      <FoldersSection />
      <MachinesSection />
      <PhoneSection />
    </div>
  );
}
