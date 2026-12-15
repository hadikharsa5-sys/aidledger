import type { Reason } from "@/lib/duplicates";
import { Badge } from "../ui";

export function ScoreBadge({ score }: { score: number }) {
  return <Badge tone={score >= 0.8 ? "danger" : "warning"}>{score.toFixed(2)}</Badge>;
}

export function ReasonChips({ reasons }: { reasons: Reason[] }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {reasons.map((r) => (
        <Badge key={r.code} tone="warning">
          {r.label}
        </Badge>
      ))}
    </div>
  );
}
