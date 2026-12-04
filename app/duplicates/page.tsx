import { Suspense } from "react";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { listCandidates, type QueueTab } from "@/lib/duplicate-review";
import { requireActor } from "@/lib/session";
import { formatDateTime, PageHeader } from "../households/ui";
import { ReasonChips, ScoreBadge } from "./ui";

export default function DuplicatesPage({ searchParams }: PageProps<"/duplicates">) {
  return (
    <Suspense fallback={<p className="mx-auto w-full max-w-md px-4 py-8 text-zinc-600">Loading…</p>}>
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
      <main className="mx-auto w-full max-w-md px-4 py-6">
        <PageHeader title="Possible duplicates" />
        <p className="text-zinc-700">Only coordinators and managers can review duplicates.</p>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-md px-4 py-6">
      <PageHeader title="Possible duplicates" subtitle="Managers and coordinators only. Nothing is merged automatically." />
      {done === "dismissed" && <p className="mb-3 rounded-lg bg-[#e3f3e8] p-3 text-sm font-semibold text-[#0b6b34]">Marked as not a duplicate. This pair won&apos;t be flagged again.</p>}
      <nav className="mb-4 flex gap-2">
        {TABS.map((t) => (
          <Link
            key={t.tab}
            href={t.tab === "open" ? "/duplicates" : `/duplicates?tab=${t.tab}`}
            aria-current={tab === t.tab ? "page" : undefined}
            className={`whitespace-nowrap rounded-full border-2 px-3 py-1.5 text-sm font-bold ${tab === t.tab ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300"}`}
          >
            {t.label} · {r.counts[t.tab]}
          </Link>
        ))}
      </nav>

      {r.candidates.length === 0 ? (
        <p className="text-zinc-600">{tab === "open" ? "No pairs waiting for review." : "Nothing here yet."}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {r.candidates.map((c) => (
            <li key={c.id}>
              <Link href={`/duplicates/${c.id}`} className="block rounded-xl border-2 border-zinc-300 px-3 py-2.5 hover:border-zinc-500">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-bold leading-snug">
                    <bdi>{c.a.headName}</bdi>
                    <br />
                    <span className="font-normal text-zinc-600">
                      <bdi>{c.b.headName}</bdi>
                    </span>
                  </p>
                  <ScoreBadge score={c.score} />
                </div>
                <ReasonChips reasons={c.reasons} />
                {c.reviewedAt && (
                  <p className="mt-1 text-xs text-zinc-600">
                    {formatDateTime(c.reviewedAt)} · {c.reviewedBy}
                  </p>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {tab === "open" && r.candidates.length > 0 && <p className="mt-3 text-sm text-zinc-600">Highest score first. A pair marked &quot;Not a duplicate&quot; never comes back.</p>}
    </main>
  );
}
