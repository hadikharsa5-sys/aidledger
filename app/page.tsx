import { Suspense } from "react";
import Link from "next/link";
import { CalendarDays, ChevronRight, Copy, FileBarChart, House, Plus, ScanLine, ScrollText, UserPlus } from "lucide-react";
import { prisma } from "@/lib/db";
import { countOpenCandidates } from "@/lib/duplicate-review";
import { can } from "@/lib/permissions";
import { getExpectedList, listRounds } from "@/lib/rounds";
import { requireActor } from "@/lib/session";
import { navItems, type NavIcon } from "./nav-items";
import { formatDate, StatusBadge } from "./rounds/ui";
import { buttonClass, cardClass, Loading, PageHeader, secondaryButtonClass, StatTile } from "./ui";

const ICONS: Record<NavIcon, typeof House> = { home: House, rounds: CalendarDays, register: UserPlus, duplicates: Copy, audit: ScrollText };

// Home page after login: the open rounds, then the pages this role can use.
export default function Home() {
  return (
    <Suspense fallback={<Loading />}>
      <HomeContent />
    </Suspense>
  );
}

async function HomeContent() {
  const actor = await requireActor();
  const rounds = await listRounds(prisma, actor);
  const open = rounds.filter((r) => r.status === "OPEN");
  const drafts = can(actor.role, "round.manage") ? rounds.filter((r) => r.status === "DRAFT") : [];
  const seesNumbers = can(actor.role, "round.viewExpected");
  const expected = new Map<string, number>();
  if (seesNumbers) {
    for (const r of open) {
      const list = await getExpectedList(prisma, actor, r.id);
      if (list.status === 200) expected.set(r.id, list.count);
    }
  }
  const openDuplicates = await countOpenCandidates(prisma, actor);
  const collected = open.reduce((n, r) => n + r.pickupCount, 0);
  const expectedTotal = [...expected.values()].reduce((n, c) => n + c, 0);
  const links = navItems(actor.role).filter((l) => l.href !== "/");

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
      <PageHeader title="Home" subtitle={open.length ? "Rounds open now and the pages you can use." : "No round is open right now."} />

      {seesNumbers && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Open rounds" value={open.length} hint={drafts.length ? `${drafts.length} in draft` : undefined} />
          <StatTile label="Expected households" value={expectedTotal} hint="across open rounds" />
          <StatTile
            label="Collected"
            value={collected}
            hint={expectedTotal ? `${Math.round((collected / expectedTotal) * 100)}% of expected` : undefined}
          />
          {openDuplicates !== null && (
            <StatTile
              label="Duplicates to review"
              value={openDuplicates}
              hint={
                <Link href="/duplicates" className="text-brand hover:underline">
                  Review queue
                </Link>
              }
            />
          )}
        </div>
      )}

      <section className="mb-8">
        <h2 className="mb-3 text-lg font-semibold">Open rounds</h2>
        {open.length === 0 ? (
          <p className={`${cardClass} border-dashed p-6 text-center text-ink-2`}>
            No round is open right now.
            {can(actor.role, "round.manage") && " Open a draft round, or create a new one."}
          </p>
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2">
            {open.map((r) => {
              const total = expected.get(r.id);
              const pct = total ? Math.min(100, Math.round((r.pickupCount / total) * 100)) : null;
              return (
                <li key={r.id} className={`${cardClass} flex flex-col gap-3 p-5`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/rounds/${r.id}`} className="text-lg font-semibold hover:underline">
                        {r.name}
                      </Link>
                      <p className="text-sm text-ink-2">
                        {formatDate(r.date)} · {r.location}
                      </p>
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                  {pct !== null ? (
                    <div>
                      <div className="mb-1 flex justify-between text-sm">
                        <span className="text-ink-2">Collected</span>
                        <span className="tabular-nums text-ink-2">
                          {r.pickupCount} / {total}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-subtle" aria-hidden>
                        <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-ink-2">
                      {r.pickupCount} {r.pickupCount === 1 ? "pickup" : "pickups"} recorded
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {can(actor.role, "pickup.record") && (
                      <Link href={`/rounds/${r.id}/scan`} className={buttonClass}>
                        <ScanLine className="size-4" aria-hidden />
                        Start scanning
                      </Link>
                    )}
                    <Link href={`/rounds/${r.id}`} className={secondaryButtonClass}>
                      Details
                    </Link>
                    {can(actor.role, "report.view") && (
                      <Link href={`/rounds/${r.id}/report`} className={secondaryButtonClass}>
                        <FileBarChart className="size-4" aria-hidden />
                        Report
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {drafts.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-lg font-semibold">Drafts to finish</h2>
          <ul className={`${cardClass} divide-y divide-line`}>
            {drafts.map((r) => (
              <li key={r.id}>
                <Link href={`/rounds/${r.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-canvas">
                  <span>
                    <span className="font-medium">{r.name}</span>
                    <span className="block text-sm text-ink-2">
                      {formatDate(r.date)} · {r.location} · {r.itemCount} {r.itemCount === 1 ? "item" : "items"}
                    </span>
                  </span>
                  <ChevronRight className="size-5 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <nav aria-label="Pages">
        <h2 className="mb-3 text-lg font-semibold">Go to</h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {links.map((l) => {
            const Icon = ICONS[l.icon];
            return (
              <li key={l.href}>
                <Link href={l.href} className={`${cardClass} flex h-full items-start gap-3 p-4 hover:border-line-strong`}>
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-subtle text-brand">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span>
                    <span className="font-medium">{l.title}</span>
                    <span className="mt-0.5 block text-sm text-ink-2">{l.text}</span>
                  </span>
                </Link>
              </li>
            );
          })}
          {can(actor.role, "round.manage") && (
            <li>
              <Link href="/rounds/new" className={`${cardClass} flex h-full items-start gap-3 p-4 hover:border-line-strong`}>
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-subtle text-brand">
                  <Plus className="size-5" aria-hidden />
                </span>
                <span>
                  <span className="font-medium">New round</span>
                  <span className="mt-0.5 block text-sm text-ink-2">Plan a distribution: date, place, items and who is eligible.</span>
                </span>
              </Link>
            </li>
          )}
        </ul>
      </nav>
    </main>
  );
}
