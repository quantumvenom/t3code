import type { TraceReviewStatus } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Badge } from "../../components/ui/badge";

export default function ReviewStatusBadge({ status }: { status: TraceReviewStatus }) {
  const gt = useGT();
  const labels = {
    pending: gt`Pending`,
    approved: gt`Approved`,
    revise: gt`Revise`,
    rejected: gt`Rejected`,
  };
  return <Badge variant={status === "approved" ? "secondary" : "outline"}>{labels[status]}</Badge>;
}
