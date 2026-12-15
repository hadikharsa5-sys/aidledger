import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check, Merge } from "lucide-react";
import { prisma } from "@/lib/db";
import { getCandidate } from "@/lib/duplicate-review";
import { requireActor } from "@/lib/session";
import { dismissAction } from "../actions";
import { FLAG_LABEL, formatDateTime, ghostButton, PageHeader, primaryButton } from "../../households/ui";
import { ReasonChips } from "../ui";
import { DismissButton } from "./dismiss-button";
import { cardClass, Loading } from "../../ui";

export default function ComparePage({ params }: PageProps<"/duplicates/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
      <ComparePageContent params={params} />
    </Suspense>
  );
}

async function ComparePageContent({ params }: Pick<PageProps<"/duplicates/[id]">, "params">) {
  const actor = await requireActor();
  const { id } = await params;
  const r = await getCandidate(prisma, actor, id);
  if (r.status === 404) notFound();
  if (r.status !== 200) {
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8 md:py-8">
        <PageHeader title="Compare" back={{ href: "/", label: "Home" }} />
        <p className="text-ink-2">Only coordinators, managers and admins can review duplicates.</p>
      </main>
    );
  }
  const c = r.candidate;

  if (c.status === "MERGED") {
    const survivor = c.a.status === "MERGED" ? c.b : c.a;
    const merged = survivor === c.a ? c.b : c.a;
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8 md:py-8">
        <div className="mb-5 rounded-lg bg-success px-5 py-6 text-white">
          <div className="mb-3 grid size-14 place-items-center rounded-full bg-white/20">
            <Check className="size-8" aria-hidden />
          </div>
          <h1 className="text-2xl font-bold">Merged</h1>
          <p className="mt-1 text-lg">One household now: {survivor.code}</p>
        </div>
        <p className="text-xl font-bold">
          <bdi>{survivor.headName}</bdi>
        </p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          <dt className="text-ink-2">Kept</dt>
          <dd className="font-mono font-bold">{survivor.code}</dd>
          <dt className="text-ink-2">Old card</dt>
          <dd className="font-bold">{merged.code} now opens this record</dd>
          <dt className="text-ink-2">By</dt>
          <dd className="font-bold">
            {c.reviewedBy}
            {c.reviewedAt && `, ${formatDateTime(c.reviewedAt)}`}
          </dd>
        </dl>
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
          <Link href={`/households/${survivor.id}`} className={ghostButton}>
            Open household
          </Link>
          <Link href="/duplicates" className={primaryButton}>
            Next pair
          </Link>
        </div>
      </main>
    );
  }

  const row = (label: string, a: React.ReactNode, b: React.ReactNode, same = false) => (
    <tr className={same ? "bg-warning-subtle font-medium" : ""}>
      <td className="w-28 border-t border-line px-4 py-3 align-top text-ink-2">{label}</td>
      <td dir="ltr" className="border-t border-line px-4 py-3 align-top [overflow-wrap:anywhere]">
        {a}
      </td>
      <td dir="ltr" className="border-t border-line px-4 py-3 align-top [overflow-wrap:anywhere]">
        {b}
      </td>
    </tr>
  );
  const members = (s: typeof c.a) => (
    <>
      <span className="font-medium">{s.members.length}</span>
      <br />
      {s.members.map((m, i) => (
        <span key={i}>
          {i > 0 && ", "}
          <bdi>{m.name}</bdi>
        </span>
      ))}
    </>
  );
  const pickups = (s: typeof c.a) => (s.pickups.length ? `${s.pickups.length} (last: ${s.pickups[0].round})` : "None");

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8 md:py-8">
      <PageHeader
        title={`Review pair · score ${c.score.toFixed(2)}`}
        subtitle={`Flagged ${formatDateTime(c.createdAt)}. Rows that match are highlighted.`}
        back={{ href: "/duplicates", label: "Possible duplicates" }}
      />
      {c.status === "DISMISSED" && (
        <p className="mb-3 rounded-md bg-subtle px-4 py-3 text-sm font-medium">
          Marked as not a duplicate by {c.reviewedBy}
          {c.reviewedAt && `, ${formatDateTime(c.reviewedAt)}`}.
        </p>
      )}
      <ReasonChips reasons={c.reasons} />
      <div className={`${cardClass} mt-4 overflow-x-auto`}>
        <table className="w-full min-w-[32rem] table-fixed border-collapse text-sm">
          <thead>
            <tr>
              <th className="w-28" />
              <th className="whitespace-nowrap px-4 py-3 text-left text-xs font-medium uppercase tracking-wide text-muted">A · {c.a.code}</th>
              <th className="whitespace-nowrap px-4 py-3 text-left text-xs font-medium uppercase tracking-wide text-muted">B · {c.b.code}</th>
            </tr>
          </thead>
          <tbody>
            {row("Name", <bdi>{c.a.headName}</bdi>, <bdi>{c.b.headName}</bdi>, c.same.name)}
            {row("Phone", <bdi>{c.a.phone ?? "None"}</bdi>, <bdi>{c.b.phone ?? "None"}</bdi>, c.same.phone)}
            {row("Area", c.a.area, c.b.area, c.same.area)}
            {row("Members", members(c.a), members(c.b), c.same.members >= 2)}
            {row("Address", <bdi>{c.a.address ?? "None"}</bdi>, <bdi>{c.b.address ?? "None"}</bdi>)}
            {row("Flags", c.a.flags.map((f) => FLAG_LABEL[f]).join(", ") || "None", c.b.flags.map((f) => FLAG_LABEL[f]).join(", ") || "None")}
            {row("Registered", `${formatDateTime(c.a.createdAt)} · ${c.a.registeredBy}`, `${formatDateTime(c.b.createdAt)} · ${c.b.registeredBy}`)}
            {row("Pickups", pickups(c.a), pickups(c.b))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-ink-2">
        <span className="mr-1 inline-block size-3 rounded-sm border border-warning bg-warning-subtle align-[-1px]" />
        the same after normalising (spelling and phone format ignored)
      </p>

      {c.status === "OPEN" && (
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          <Link href={`/duplicates/${c.id}/merge`} className={primaryButton}>
            <Merge className="size-5" aria-hidden />
            Merge these two
          </Link>
          <DismissButton action={dismissAction.bind(null, c.id)} />
        </div>
      )}
    </main>
  );
}
