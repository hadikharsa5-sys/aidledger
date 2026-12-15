"use client";

import { useState, useTransition } from "react";
import { resolvePickupConflictAction } from "@/app/pickups/actions";

// MR-19: a coordinator or admin closes a sync conflict with a note saying what
// was done. The server checks the role again and logs it.

const MESSAGES: Record<string, string> = {
  note_required: "Write what was done about this pickup.",
  forbidden: "Only coordinators and admins can resolve a conflict.",
  conflict_not_found_or_resolved: "Already resolved. Reload the page.",
};

export function ResolveConflictButton({ conflictId, roundId }: { conflictId: string; roundId: string }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-3 rounded-md border border-zinc-900 px-3 py-1 text-sm font-semibold">
        Mark resolved
      </button>
    );
  }

  const submit = () => {
    if (!note.trim()) return setError(MESSAGES.note_required);
    startTransition(async () => {
      const res = await resolvePickupConflictAction({ conflictId, roundId, note });
      if (res.status === 200) return setOpen(false);
      setError(MESSAGES["error" in res ? res.error : ""] ?? "Couldn't save. Try again.");
    });
  };

  return (
    <div className="mt-3 grid gap-2">
      <label className="grid gap-1">
        What was done (required)
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
          rows={2}
          autoFocus
          placeholder="e.g. Voided the table 1 pickup; it was a mis-scan"
          className="rounded-md border border-zinc-300 px-2 py-1.5 text-base"
        />
      </label>
      {error && (
        <p role="alert" className="font-medium text-red-800">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={submit} disabled={pending} className="rounded-md bg-zinc-900 px-3 py-1.5 font-semibold text-white disabled:opacity-60">
          {pending ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
          disabled={pending}
          className="rounded-md border border-zinc-300 px-3 py-1.5 font-medium"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
