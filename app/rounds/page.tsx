import { Suspense } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { prisma } from "@/lib/db";
import { can } from "@/lib/permissions";
import { listRounds } from "@/lib/rounds";
import { requireActor } from "@/lib/session";
import { buttonClass, formatDate, PageHeader, StatusBadge } from "./ui";
import { Loading, rowClass, tableWrapClass, thClass } from "../ui";

// The page reads the session and the database at request time, so with
// Cache Components it streams in behind a Suspense boundary.
export default function RoundsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <RoundsPageContent />
    </Suspense>
  );
}

async function RoundsPageContent() {
  const actor = await requireActor();
  const rounds = await listRounds(prisma, actor);
  const canManage = can(actor.role, "round.manage");

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
      <PageHeader title="Distribution rounds" subtitle="Every round of your organisation, newest first.">
        {canManage && (
          <Link href="/rounds/new" className={buttonClass}>
            <Plus className="size-4" aria-hidden />
            New round
          </Link>
        )}
      </PageHeader>

      {rounds.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line-strong bg-surface p-8 text-center text-ink-2">
          No rounds yet.{canManage && " Create the first one with “New round”."}
        </p>
      ) : (
        <div className={tableWrapClass}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th className={thClass}>Round</th>
                <th className={thClass}>Date</th>
                <th className={thClass}>Location</th>
                <th className={thClass}>Status</th>
                <th className={`${thClass} text-right`}>Pickups</th>
              </tr>
            </thead>
            <tbody>
              {rounds.map((r) => (
                <tr key={r.id} className={`${rowClass} hover:bg-canvas`}>
                  <td className="px-4 py-3">
                    <Link href={`/rounds/${r.id}`} className="font-medium underline-offset-2 hover:underline">
                      {r.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3">{formatDate(r.date)}</td>
                  <td className="px-4 py-3">{r.location}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.pickupCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
