import { Suspense } from "react";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { can, type Permission } from "@/lib/permissions";
import { listRounds } from "@/lib/rounds";
import { requireActor } from "@/lib/session";
import { buttonClass, formatDate, PageHeader, secondaryButtonClass } from "./rounds/ui";

// Home page after login: the open rounds, and links to the pages this role can use.
export default function Home() {
  return (
    <Suspense fallback={<p className="mx-auto w-full max-w-4xl px-4 py-8 text-zinc-600">Loading…</p>}>
      <HomeContent />
    </Suspense>
  );
}

const LINKS: { href: string; title: string; text: string; permission?: Permission }[] = [
  { href: "/rounds", title: "Distribution rounds", text: "See rounds, their items and who has collected." },
  { href: "/households/new", title: "Register a household", text: "Add a family with consent and print its card.", permission: "household.register" },
  { href: "/rounds/new", title: "New round", text: "Plan a distribution: date, place, items and who is eligible.", permission: "round.manage" },
  { href: "/duplicates", title: "Possible duplicates", text: "Review households that may be registered twice.", permission: "duplicate.review" },
  { href: "/audit", title: "Audit log", text: "Who changed what, and when.", permission: "audit.view" },
];

async function HomeContent() {
  const actor = await requireActor();
  const open = (await listRounds(prisma, actor)).filter((r) => r.status === "OPEN");
  const canScan = can(actor.role, "pickup.record");
  const links = LINKS.filter((l) => !l.permission || can(actor.role, l.permission));

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-8">
      <PageHeader title="AidLedger" />

      <section className="mb-8">
        <h2 className="mb-2 font-semibold">Open rounds</h2>
        {open.length === 0 ? (
          <p className="rounded-md border border-dashed border-zinc-300 p-6 text-center text-zinc-600">No round is open right now.</p>
        ) : (
          <ul className="divide-y divide-zinc-200 rounded-md border border-zinc-200">
            {open.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <Link href={`/rounds/${r.id}`} className="font-medium underline-offset-2 hover:underline">
                    {r.name}
                  </Link>
                  <p className="text-sm text-zinc-600">
                    {formatDate(r.date)} · {r.location} · {r.pickupCount} {r.pickupCount === 1 ? "pickup" : "pickups"}
                  </p>
                </div>
                {canScan ? (
                  <Link href={`/rounds/${r.id}/scan`} className={buttonClass}>
                    Start scanning
                  </Link>
                ) : (
                  <Link href={`/rounds/${r.id}`} className={secondaryButtonClass}>
                    Open
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <nav aria-label="Pages">
        <ul className="grid gap-4 sm:grid-cols-2">
          {links.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="block h-full rounded-md border border-zinc-200 p-4 hover:border-zinc-400">
                <span className="font-medium">{l.title}</span>
                <span className="mt-1 block text-sm text-zinc-600">{l.text}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}
