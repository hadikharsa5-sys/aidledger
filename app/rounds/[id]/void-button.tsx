"use client";

import { useState, useTransition } from "react";
import { voidPickupAction } from "@/app/pickups/actions";

// MR-16: a coordinator or admin cancels a pickup recorded by mistake.
// The reason is required and goes into the audit log; the household can then
// collect again. The server checks the role again, so hiding this button from
// volunteers is only for clarity, not for safety.

const MESSAGES: Record<string, string> = {
  reason_required: "Write why this pickup is being cancelled.",
  forbidden: "Only coordinators and admins can cancel a pickup.",
  pickup_not_found_or_already_voided: "This pickup was already cancelled. Reload the page.",
  round_closed: "This round is closed, so its pickups can't be cancelled.",
};

export function VoidButton({
  pickupId,
  roundId,
  householdName,
  onVoided,
  large = false,
}: {
  pickupId: string;
  roundId: string;
  householdName: string;
  onVoided?: () => void;
  large?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    if (!reason.trim()) {
      setError(MESSAGES.reason_required);
      return;
    }
    startTransition(async () => {
      const res = await voidPickupAction({ pickupId, roundId, reason });
      if (res.status === 200) {
        setOpen(false);
        setReason("");
        setError(null);
        onVoided?.();
      } else {
        setError(MESSAGES["error" in res ? res.error : ""] ?? "Couldn't cancel the pickup. Try again.");
      }
    });
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          large
            ? "w-full rounded-lg border-2 border-danger px-4 py-3 text-lg font-semibold text-danger"
            : "rounded-md border border-danger px-2.5 py-1 text-xs font-semibold text-danger"
        }
      >
        {large ? "Cancel this pickup (coordinator)" : "Void"}
      </button>
    );
  }

  return (
    <div className="mt-1 grid gap-2 rounded-md border border-danger p-3 text-left text-sm">
      <p className="font-medium">
        Cancel the pickup for <bdi>{householdName}</bdi>? They will be able to collect again.
      </p>
      <label className="grid gap-1">
        Reason (required)
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          rows={2}
          autoFocus
          placeholder="e.g. Scanned the wrong card"
          className="rounded-md border border-line px-2 py-1.5 text-base"
        />
      </label>
      {error && (
        <p role="alert" className="font-medium text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={submit} disabled={pending} className="rounded-md bg-danger px-3 py-1.5 font-semibold text-white disabled:opacity-60">
          {pending ? "Cancelling…" : "Cancel pickup"}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
          disabled={pending}
          className="rounded-md border border-line px-3 py-1.5 font-medium"
        >
          Keep it
        </button>
      </div>
    </div>
  );
}
