import type { RoundStatus, VulnerabilityFlag } from "@/generated/prisma/client";
import { Badge, type Tone } from "../ui";

export { buttonClass, PageHeader, secondaryButtonClass } from "../ui";

// Small shared pieces for the round pages.

export const STATUS_LABEL: Record<RoundStatus, string> = { DRAFT: "Draft", OPEN: "Open", CLOSED: "Closed" };

const STATUS_TONE: Record<RoundStatus, Tone> = { DRAFT: "neutral", OPEN: "success", CLOSED: "info" };

export function StatusBadge({ status }: { status: RoundStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}

export const FLAG_LABEL: Record<VulnerabilityFlag, string> = {
  ELDERLY: "Elderly",
  DISABILITY: "Disability",
  SINGLE_PARENT: "Single parent",
  CHRONIC_ILLNESS: "Chronic illness",
  DISPLACED: "Displaced",
  LARGE_FAMILY: "Large family",
  OTHER: "Other",
};

export function formatDate(d: Date) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Beirut" }).format(d);
}

export function formatDateTime(d: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Beirut",
  }).format(d);
}

/** Shown when a round's saved eligibility rules can't be read. Nobody is treated as eligible until they are fixed. */
export function RulesUnreadable({ error, canFix }: { error: string; canFix: boolean }) {
  return (
    <div role="alert" className="mb-6 rounded-md border border-danger/30 bg-danger-subtle p-4 text-sm text-danger">
      <p className="font-semibold">This round&apos;s eligibility rules can&apos;t be read.</p>
      <p className="mt-1">
        Nobody is treated as eligible until they are fixed: the expected list is empty and pickups are refused.
        {canFix ? " Set the rules again below and save." : " Ask an admin to fix them."}
      </p>
      <p className="mt-1 text-xs">Details: {error}</p>
    </div>
  );
}
