import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileBarChart, Pencil, ScanLine } from "lucide-react";
import { prisma } from "@/lib/db";
import { can } from "@/lib/permissions";
import { getExpectedList, getRound } from "@/lib/rounds";
import { requireActor } from "@/lib/session";
import { buttonClass, FLAG_LABEL, formatDate, formatDateTime, PageHeader, RulesUnreadable, secondaryButtonClass, StatusBadge } from "../ui";
import { listPickups } from "@/lib/pickups";
import { listPickupConflicts } from "@/lib/pickup-sync";
import { StatusButton } from "./status-button";
import { SyncConflicts, SyncConflictsAlert } from "./sync-conflicts";
import { VoidButton } from "./void-button";
import { Loading, rowClass, Section, StatTile, tableWrapClass, thClass } from "../../ui";

// The page reads the session and the database at request time, so with
// Cache Components it streams in behind a Suspense boundary.
export default function RoundPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Loading />}>
      <RoundPageContent params={params} />
    </Suspense>
  );
}

async function RoundPageContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireActor();
  const round = await getRound(prisma, actor, id);
  if (!round) notFound();

  const canManage = can(actor.role, "round.manage");
  const expected = can(actor.role, "round.viewExpected") ? await getExpectedList(prisma, actor, id) : null;
  const rules = round.eligibility;
  const pickups = can(actor.role, "round.viewExpected") ? await listPickups(prisma, actor, id) : null;
  const conflicts = can(actor.role, "round.viewExpected") ? await listPickupConflicts(prisma, actor, id) : null;
  // Voiding is only allowed while the round is open (a Closed round's numbers are final).
  const canVoid = can(actor.role, "pickup.void") && round.status === "OPEN";

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
      <PageHeader
        title={round.name}
        badge={<StatusBadge status={round.status} />}
        subtitle={`${formatDate(round.date)} · ${round.location}`}
        back={{ href: "/rounds", label: "Rounds" }}
      >
        {canManage && round.status !== "CLOSED" && (
          <Link href={`/rounds/${id}/edit`} className={secondaryButtonClass}>
            <Pencil className="size-4" aria-hidden />
            Edit
          </Link>
        )}
        {canManage && round.status === "DRAFT" && <StatusButton roundId={id} to="OPEN" label="Open round" />}
        {canManage && round.status === "OPEN" && <StatusButton roundId={id} to="CLOSED" label="Close round" />}
        {can(actor.role, "report.view") && round.status !== "DRAFT" && (
          <Link href={`/rounds/${id}/report`} className={secondaryButtonClass}>
            <FileBarChart className="size-4" aria-hidden />
            Report
          </Link>
        )}
        {round.status === "OPEN" && can(actor.role, "pickup.record") && (
          <Link href={`/rounds/${id}/scan`} className={buttonClass}>
            <ScanLine className="size-4" aria-hidden />
            Start scanning
          </Link>
        )}
      </PageHeader>

      {round.eligibilityError && (
        <RulesUnreadable error={round.eligibilityError} canFix={canManage && round.status === "DRAFT"} />
      )}

      {conflicts?.status === 200 && <SyncConflictsAlert open={conflicts.open} />}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {expected?.status === 200 && <StatTile label="Expected households" value={expected.count} hint="match the rules below" />}
        <StatTile
          label="Pickups recorded"
          value={round.pickupCount}
          hint={expected?.status === 200 && expected.count > 0 ? `${Math.round((round.pickupCount / expected.count) * 100)}% of expected` : undefined}
        />
        <StatTile label="Items per household" value={round.items.length} hint={round.items.length === 1 ? "item" : "items"} />
        <StatTile label="Created by" value={<span className="text-lg">{round.createdBy.name}</span>} />
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Section title="Items per household">
          {round.items.length === 0 ? (
            <p className="text-sm text-ink-2">No items yet. A round needs at least one item before it can open.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {round.items.map((it) => (
                <li key={it.id} className="flex justify-between py-2.5">
                  <span>{it.name}</span>
                  <span className="font-medium tabular-nums">× {it.quantityPerHousehold}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Who is eligible">
          {rules ? (
            <ul className="divide-y divide-line text-sm">
              <li className="py-2.5">{rules.areas?.length ? `Areas: ${rules.areas.join(", ")}` : "Every area"}</li>
              <li className="py-2.5">{rules.flags?.length ? `At least one of: ${rules.flags.map((f) => FLAG_LABEL[f]).join(", ")}` : "No vulnerability requirement"}</li>
              <li className="py-2.5">{rules.minHouseholdSize ? `${rules.minHouseholdSize} or more people` : "Any household size"}</li>
            </ul>
          ) : (
            <p className="text-sm font-medium text-danger">The saved rules can&apos;t be read (see above).</p>
          )}
        </Section>
      </div>

      {expected?.status === 200 && (
        <section>
          <h2 className="mb-1 text-lg font-semibold">
            Expected households: <span className="tabular-nums">{expected.count}</span>
          </h2>
          <p className="mb-3 text-sm text-ink-2">Active households that match the rules above. A merged household is counted once.</p>
          {expected.count > 0 && (
            <div className={`${tableWrapClass} max-h-[32rem] overflow-y-auto`}>
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-surface">
                  <tr>
                    <th className={thClass}>Head of household</th>
                    <th className={thClass}>Area</th>
                    <th className={`${thClass} text-right`}>People</th>
                    <th className={thClass}>Card code</th>
                  </tr>
                </thead>
                <tbody>
                  {expected.households.map((h) => (
                    <tr key={h.id} className={rowClass}>
                      <td className="px-4 py-2.5">
                        <bdi>{h.headName}</bdi>
                      </td>
                      <td className="px-4 py-2.5">{h.area}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{h.size}</td>
                      <td className="px-4 py-2.5 font-mono text-xs">{h.code}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {conflicts?.status === 200 && (
        <SyncConflicts roundId={id} conflicts={conflicts.conflicts} canResolve={can(actor.role, "pickup.void")} />
      )}

      {pickups?.status === 200 && (
        <section className="mt-8">
          <h2 className="mb-1 text-lg font-semibold">
            Pickup history: <span className="tabular-nums">{pickups.total}</span>
          </h2>
          <p className="mb-3 text-sm text-ink-2">
            Newest first. Cancelled pickups stay in the list with who cancelled them and why.
            {pickups.total > pickups.pickups.length && ` Showing the latest ${pickups.pickups.length}.`}
          </p>
          {pickups.total > 0 && (
            <div className={`${tableWrapClass} max-h-[32rem] overflow-y-auto`}>
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-surface">
                  <tr>
                    <th className={thClass}>When</th>
                    <th className={thClass}>Household</th>
                    <th className={thClass}>Volunteer</th>
                    <th className={thClass}>Collected by</th>
                    <th className={thClass}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {pickups.pickups.map((p) => (
                    <tr key={p.id} className={`${rowClass} align-top ${p.voided ? "text-muted" : ""}`}>
                      <td className="whitespace-nowrap px-4 py-2.5">{formatDateTime(p.recordedAt)}</td>
                      <td className="px-4 py-2.5">
                        <bdi className={p.voided ? "line-through" : ""}>{p.household.headName}</bdi>
                        <span className="block font-mono text-xs">{p.household.code}</span>
                      </td>
                      <td className="px-4 py-2.5">
                        {p.volunteer}
                        {p.point && <span className="block text-xs text-ink-2">{p.point}</span>}
                      </td>
                      <td className="px-4 py-2.5">{p.proxy ? `${p.proxy.name} (${p.proxy.relation})` : "Household"}</td>
                      <td className="px-4 py-2.5">
                        {p.voided ? (
                          <span>
                            Cancelled by {p.voided.by}, {formatDateTime(p.voided.at)}
                            <span className="block text-xs">Reason: {p.voided.reason}</span>
                          </span>
                        ) : canVoid ? (
                          <VoidButton pickupId={p.id} roundId={id} householdName={p.household.headName} />
                        ) : (
                          "Collected"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
