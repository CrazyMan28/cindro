/**
 * Settings › Connected: Accounts and Tools & add-ons (P03), Devices and Coding agents (P04) as
 * sections (Devices and Coding agents share Devices' fold and code card); the other rows stay ask rows.
 */
import { DevicesUiProvider } from "../../../services/devices";
import * as y from "../you/you.css";
import { CodingSection } from "../devices/CodingSection";
import { DevicesSection } from "../devices/DevicesSection";
import { AccountsSection } from "./Accounts";
import { ToolsSection } from "./Tools";

/** `focusRow` is the row the sheet was reached through (search, a card's place): a pairing row opens Devices. */
export function ConnectedPanel({ focusRow }: { focusRow?: string | undefined }) {
  return (
    <div className={y.sections}>
      <AccountsSection />
      <ToolsSection />
      <DevicesUiProvider focusRow={focusRow}>
        <DevicesSection />
        <CodingSection />
      </DevicesUiProvider>
    </div>
  );
}
