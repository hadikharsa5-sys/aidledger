import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { getCandidate } from "@/lib/duplicate-review";
import { requireActor } from "@/lib/session";
import { dismissAction } from "../actions";
import { FLAG_LABEL, formatDateTime, PageHeader, primaryButton } from "../../households/ui";
import { ReasonChips } from "../ui";
import { DismissButton } from "./dismiss-button";

export default function ComparePage({ params }: PageProps<"/duplicates/[id]">) {
  return (
    <Suspense fallback={<p className="mx-auto w-full max-w-md px-4 py-8 text-zinc-600">Loading…</p>}>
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
      <main className="mx-auto w-full max-w-md px-4 py-6">
        <PageHeader title="Compare" back={{ href: "/duplicates", label: "Possible duplicates" }} />
        <p className="text-zinc-700">Only coordinators and managers can review duplicates.</p>
      </main>
    );
  }
  const c = r.candidate;

  if (c.status === "MERGED") {
    const survivor = c.a.status === "MERGED" ? c.b : c.a;
    const merged = survivor === c.a ? c.b : c.a;
    return (
      <main className="mx-auto w-full max-w-md px-4 py-6">
        <div className="-mx-4 -mt-6 mb-5 bg-[#0b6b34] px-4 py-6 text-white">
          <div className="mb-2 grid size-14 place-items-center rounded-full bg-white text-3xl font-black text-[#0b6b34]">✓</div>
          <h1 className="text-2xl font-extrabold">Merged</h1>
          <p className="mt-1 text-lg">One household now: {survivor.code}</p>
        </div>
        <p className="text-xl font-extrabold">
          <bdi>{survivor.headName}</bdi>
        </p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          <dt className="text-zinc-600">Kept</dt>
          <dd className="font-mono font-bold">{survivor.code}</dd>
          <dt className="text-zinc-600">Old card</dt>
          <dd className="font-bold">{merged.code} now opens this record</dd>
          <dt className="text-zinc-600">By</dt>
          <dd className="font-bold">
            {c.reviewedBy}
            {c.reviewedAt && `, ${formatDateTime(c.reviewedAt)}`}
          </dd>
        </dl>
        <div className="mt-6 flex flex-col gap-2">
          <Link href={`/households/${survivor.id}`} className="block w-full rounded-xl border-[3px] border-zinc-900 px-4 py-3 text-center font-bold">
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
    <tr className={same ? "bg-[#fbeee2] font-extrabold" : ""}>
      <td className="w-20 border-b border-zinc-200 px-1 py-2 align-top text-zinc-600">{label}</td>
      <td dir="ltr" className="border-b border-zinc-200 px-1 py-2 align-top [overflow-wrap:anywhere]">{a}</td>
      <td dir="ltr" className="border-b border-zinc-200 px-1 py-2 align-top [overflow-wrap:anywhere]">{b}</td>
    </tr>
  );
  const members = (s: typeof c.a) => (
    <>
      <span className="font-bold">{s.members.length}</span>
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
    <main className="mx-auto w-full max-w-md px-4 py-6">
      <PageHeader
        title="Compare"
        subtitle={`Score ${c.score.toFixed(2)} · flagged ${formatDateTime(c.createdAt)}`}
        back={{ href: "/duplicates", label: "Possible duplicates" }}
      />
      {c.status === "DISMISSED" && (
        <p className="mb-3 rounded-lg bg-zinc-100 p-3 text-sm font-semibold">
          Marked as not a duplicate by {c.reviewedBy}
          {c.reviewedAt && `, ${formatDateTime(c.reviewedAt)}`}.
        </p>
      )}
      <ReasonChips reasons={c.reasons} />
      <table className="mt-3 w-full table-fixed border-collapse text-sm">
        <thead>
          <tr>
            <th className="w-20" />
            <th className="whitespace-nowrap border-b-2 border-zinc-900 px-1 py-1.5 text-left text-xs">A · {c.a.code}</th>
            <th className="whitespace-nowrap border-b-2 border-zinc-900 px-1 py-1.5 text-left text-xs">B · {c.b.code}</th>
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
      <p className="mt-2 text-xs text-zinc-600">
        <span className="mr-1 inline-block size-3 border border-[#8a3a0b] bg-[#fbeee2] align-[-1px]" />
        the same after normalising (spelling and phone format ignored)
      </p>

      {c.status === "OPEN" && (
        <div className="mt-5 flex flex-col gap-2">
          <Link href={`/duplicates/${c.id}/merge`} className={primaryButton}>
            Merge these two
          </Link>
          <DismissButton action={dismissAction.bind(null, c.id)} />
        </div>
      )}
    </main>
  );
}
