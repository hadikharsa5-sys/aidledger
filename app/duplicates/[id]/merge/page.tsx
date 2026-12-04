import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getCandidate } from "@/lib/duplicate-review";
import { requireActor } from "@/lib/session";
import { mergeAction } from "../../actions";
import { formatDateTime, PageHeader } from "../../../households/ui";
import { MergeForm } from "./merge-form";

export default function MergePage({ params }: PageProps<"/duplicates/[id]/merge">) {
  return (
    <Suspense fallback={<p className="mx-auto w-full max-w-md px-4 py-8 text-zinc-600">Loading…</p>}>
      <MergePageContent params={params} />
    </Suspense>
  );
}

async function MergePageContent({ params }: Pick<PageProps<"/duplicates/[id]/merge">, "params">) {
  const actor = await requireActor();
  const { id } = await params;
  const r = await getCandidate(prisma, actor, id);
  if (r.status === 404) notFound();
  if (r.status !== 200) {
    return (
      <main className="mx-auto w-full max-w-md px-4 py-6">
        <PageHeader title="Merge" />
        <p className="text-zinc-700">Only coordinators and managers can merge households.</p>
      </main>
    );
  }
  const c = r.candidate;
  if (c.status !== "OPEN") redirect(`/duplicates/${c.id}`);

  // Pre-select the record with pickup history, otherwise the older one.
  const suggested = c.b.pickups.length > c.a.pickups.length ? c.b.id : c.a.id;
  const option = (s: typeof c.a, label: string) => ({
    id: s.id,
    title: `Keep ${label} · ${s.code}`,
    name: s.headName,
    detail: `registered ${formatDateTime(s.createdAt)} · ${s.pickups.length ? `${s.pickups.length} pickup${s.pickups.length > 1 ? "s" : ""}` : "no pickups"}`,
    code: s.code,
  });

  return (
    <main className="mx-auto w-full max-w-md px-4 py-6">
      <PageHeader title="Merge" subtitle="Choose the record to keep" back={{ href: `/duplicates/${c.id}`, label: "Compare" }} />
      <MergeForm action={mergeAction.bind(null, c.id)} options={[option(c.a, "A"), option(c.b, "B")]} suggested={suggested} backHref={`/duplicates/${c.id}`} />
    </main>
  );
}
