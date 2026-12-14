/** Settings › Connected (P03): Accounts and Tools & add-ons as sections; the other rows stay ask rows. */
import { AccountsSection } from "./Accounts";
import * as s from "./connected.css";
import { ToolsSection } from "./Tools";

export function ConnectedPanel() {
  return (
    <div className={s.panel}>
      <AccountsSection />
      <ToolsSection />
    </div>
  );
}
