/** S06 (stub for the red commit). */
import type { ApprovalFlow } from "../services/approvals";
import type { Approval } from "../store/ingest";

export interface ApprovalCardProps {
  approval: Approval;
  botName: string;
  detail: "simple" | "detailed";
  flow: ApprovalFlow;
  phoneHasKeys: boolean;
  onApprove: (scope: string) => void;
  onDeny: (note: string) => void;
}
export const ApprovalCard: (props: ApprovalCardProps) => null = () => null;
