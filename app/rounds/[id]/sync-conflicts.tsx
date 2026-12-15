import type { ConflictRow } from "@/lib/pickup-sync";
import { formatDateTime } from "../ui";
import { ResolveConflictButton } from "./resolve-conflict-button";

// MR-19: offline pickups the server couldn't record when they synced. They are
// kept here for the coordinator, never dropped: the items were handed over.

const REASON: Record<string, string> = {
  already_collected: "The family had already collected on another phone",
  round_not_open: "The round was closed when it synced",
  not_eligible: "Not eligible (the phone's list was out of date)",
  household_merged: "The household was merged while the phone was offline",
  household_inactive: "The household was made inactive",
  household_not_found: "Card not registered",
  invalid_eligibility: "The round's rules couldn't be read",
  proxy_incomplete: "Proxy details were incomplete",
};

export function SyncConflictsAlert({ open }: { open: number }) {
  if (open === 0) return null;
  return (
    <a href="#sync-conflicts" className="mb-6 block rounded-md border border-danger/30 bg-danger-subtle px-4 py-3 font-semibold text-danger">
      ! {open} offline {open === 1 ? "pickup needs" : "pickups need"} review: see Sync conflicts below
    </a>
  );
}

export function SyncConflicts({ roundId, conflicts, canResolve }: { roundId: string; conflicts: ConflictRow[]; canResolve: boolean }) {
  if (conflicts.length === 0) return null;
  return (
    <section id="sync-conflicts" className="mt-8">
      <h2 className="mb-1 text-lg font-semibold">
        Sync conflicts: <span className="tabular-nums">{conflicts.filter((c) => !c.resolved).length}</span> open
      </h2>
      <p className="mb-3 text-sm text-ink-2">
        Pickups recorded on a phone with no signal that couldn&apos;t be recorded when they synced. The items were handed over, so check
        what happened, void a pickup if one was wrong, then mark the conflict resolved with a note.
      </p>
      <ul className="grid gap-3">
        {conflicts.map((c) => (
          <li key={c.id} className={`rounded-lg border bg-surface p-4 text-sm ${c.resolved ? "border-line text-ink-2" : "border-danger/40"}`}>
            <p className="font-semibold">
              {c.household ? <bdi>{c.household.headName}</bdi> : "Unknown card"} · <span className="font-mono">{c.householdCode}</span>
            </p>
            <p className={c.resolved ? "" : "font-medium text-danger"}>{REASON[c.reason] ?? c.reason}</p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">
              <dt className="text-ink-2">Offline pickup</dt>
              <dd>
                {formatDateTime(c.recordedAt)} by {c.volunteer}
                {c.point && `, ${c.point}`}
                {c.proxy && `, collected by ${c.proxy.name} (${c.proxy.relation})${c.proxy.idOrNote ? `, ${c.proxy.idOrNote}` : ""}`}
              </dd>
              {c.existing && (
                <>
                  <dt className="text-ink-2">Recorded pickup</dt>
                  <dd>
                    {formatDateTime(c.existing.at)} by {c.existing.volunteer}
                    {c.existing.point && `, ${c.existing.point}`}
                  </dd>
                </>
              )}
              <dt className="text-ink-2">Synced</dt>
              <dd>
                {formatDateTime(c.syncedAt)} from phone <span className="font-mono text-xs">{c.deviceId.slice(0, 8)}</span>
              </dd>
              {c.resolved && (
                <>
                  <dt className="text-ink-2">Resolved</dt>
                  <dd>
                    {formatDateTime(c.resolved.at)} by {c.resolved.by}: {c.resolved.note}
                  </dd>
                </>
              )}
            </dl>
            {!c.resolved && canResolve && <ResolveConflictButton conflictId={c.id} roundId={roundId} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
