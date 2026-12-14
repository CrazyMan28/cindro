/** Settings › Connected (P03): Accounts and Tools & add-ons as sections; the other rows stay ask rows. */
import * as y from "../you/you.css";
import { AccountsSection } from "./Accounts";
import { ToolsSection } from "./Tools";

export function ConnectedPanel() {
  return (
    <div className={y.sections}>
      <AccountsSection />
      <ToolsSection />
    </div>
  );
}
