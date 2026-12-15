import { Suspense } from "react";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { listCandidates, type QueueTab } from "@/lib/duplicate-review";
import { requireActor } from "@/lib/session";
import { formatDateTime, PageHeader } from "../households/ui";
import { ReasonChips, ScoreBadge } from "./ui";
import { Loading, Notice, rowClass, secondaryButtonClass, tableWrapClass, thClass } from "../ui";

export default function DuplicatesPage({ searchParams }: PageProps<"/duplicates">) {
  return (
    <Suspense fallback={<Loading />}>
      <DuplicatesPageContent searchParams={searchParams} />
    </Suspense>
  );
}

const TABS: { tab: QueueTab; label: string }[] = [
  { tab: "open", label: "Open" },
  { tab: "merged", label: "Merged" },
  { tab: "dismissed", label: "Not duplicates" },
];

async function DuplicatesPageContent({ searchParams }: Pick<PageProps<"/duplicates">, "searchParams">) {
  const actor = await requireActor();
  const { tab: rawTab, done } = await searchParams;
  const tab: QueueTab = rawTab === "merged" || rawTab === "dismissed" ? rawTab : "open";
  const r = await listCandidates(prisma, actor, tab);
  if (r.status !== 200) {
    return (
      <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
        <PageHeader title="Possible duplicates" />
        <p className="text-ink-2">Only coordinators, managers and admins can review duplicates.</p>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
      <PageHeader title="Possible duplicates" subtitle="Nothing is merged automatically. Every decision is written to the audit log." />
      {done === "dismissed" && (
        <div className="mb-4">
          <Notice tone="success">Marked as not a duplicate. This pair won&apos;t be flagged again.</Notice>
        </div>
      )}
      <nav aria-label="Queue" className="mb-4 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link
            key={t.tab}
            href={t.tab === "open" ? "/duplicates" : `/duplicates?tab=${t.tab}`}
            aria-current={tab === t.tab ? "page" : undefined}
            className={`whitespace-nowrap rounded-full px-3 py-1 text-sm font-medium ${tab === t.tab ? "bg-brand-subtle text-brand" : "bg-subtle text-ink-2 hover:text-ink"}`}
          >
            {t.label} · {r.counts[t.tab]}
          </Link>
        ))}
      </nav>

      {r.candidates.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line-strong bg-surface p-8 text-center text-ink-2">
          {tab === "open" ? "No pairs waiting for review." : "Nothing here yet."}
        </p>
      ) : (
        <div className={tableWrapClass}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th className={thClass}>Household A</th>
                <th className={thClass}>Household B</th>
                <th className={thClass}>Why flagged</th>
                <th className={thClass}>Score</th>
                {tab !== "open" && <th className={thClass}>Decided</th>}
                <th className={thClass}>
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {r.candidates.map((c) => (
                <tr key={c.id} className={`${rowClass} align-top`}>
                  <td className="px-4 py-3">
                    <bdi className="font-medium">{c.a.headName}</bdi>
                    <span className="block font-mono text-xs text-ink-2">{c.a.code}</span>
                  </td>
                  <td className="px-4 py-3">
                    <bdi className="font-medium">{c.b.headName}</bdi>
                    <span className="block font-mono text-xs text-ink-2">{c.b.code}</span>
                  </td>
                  <td className="px-4 py-3 [&>div]:mt-0">
                    <ReasonChips reasons={c.reasons} />
                  </td>
                  <td className="px-4 py-3">
                    <ScoreBadge score={c.score} />
                  </td>
                  {tab !== "open" && (
                    <td className="whitespace-nowrap px-4 py-3 text-ink-2">
                      {c.reviewedAt && formatDateTime(c.reviewedAt)}
                      <span className="block text-xs">{c.reviewedBy}</span>
                    </td>
                  )}
                  <td className="px-4 py-3 text-right">
                    <Link href={`/duplicates/${c.id}`} className={`${secondaryButtonClass} py-1.5`}>
                      {tab === "open" ? "Review" : "View"}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tab === "open" && r.candidates.length > 0 && (
        <p className="mt-3 text-sm text-ink-2">Highest score first. A pair marked &quot;Not a duplicate&quot; never comes back.</p>
      )}
    </main>
  );
}
