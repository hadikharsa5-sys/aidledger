import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { canPrintCard, cardBlockedReason } from "@/lib/household-code";
import { getHousehold } from "@/lib/households";
import { requireActor } from "@/lib/session";
import { AGE_BAND_LABEL, FLAG_LABEL, formatDateTime, ghostButton, PageHeader, primaryButton, RELATION_LABEL, SEX_LABEL } from "../ui";

export default function HouseholdPage({ params, searchParams }: PageProps<"/households/[id]">) {
  return (
    <Suspense fallback={<p className="mx-auto w-full max-w-md px-4 py-8 text-zinc-600">Loading…</p>}>
      <HouseholdPageContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function HouseholdPageContent({ params, searchParams }: PageProps<"/households/[id]">) {
  const actor = await requireActor();
  const { id } = await params;
  const { registered, review } = await searchParams;
  const h = await getHousehold(prisma, actor, id);
  if (!h) notFound();
  const printable = canPrintCard(actor, h) && !cardBlockedReason(h);

  return (
    <main className="mx-auto w-full max-w-md px-4 py-6">
      {registered === "1" ? (
        <div className="-mx-4 -mt-6 mb-5 bg-[#0b6b34] px-4 py-6 text-white">
          <div className="mb-2 grid size-14 place-items-center rounded-full bg-white text-3xl font-black text-[#0b6b34]">✓</div>
          <h1 className="text-2xl font-extrabold">Household registered</h1>
          <p className="mt-1 text-lg">Give the family their card</p>
          {review === "1" && <p className="mt-2 rounded-lg bg-white/15 px-3 py-2 font-semibold">Sent to a coordinator to check for a duplicate</p>}
        </div>
      ) : (
        <PageHeader title="Household" />
      )}

      <p className="text-xl font-extrabold" dir="auto">
        {h.headName}
      </p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-base">
        <dt className="text-zinc-600">Code</dt>
        <dd className="font-mono font-bold">{h.code}</dd>
        <dt className="text-zinc-600">People</dt>
        <dd className="font-bold">
          {h.size} · {h.area}
        </dd>
        {h.status !== "ACTIVE" && (
          <>
            <dt className="text-zinc-600">Status</dt>
            <dd className="font-bold">
              {h.status === "MERGED" && h.mergedInto ? (
                <>
                  Merged into{" "}
                  <Link href={`/households/${h.mergedInto.id}`} className="text-[#14508a] underline">
                    {h.mergedInto.code}
                  </Link>
                </>
              ) : h.status === "MERGED" ? (
                "Merged into another household"
              ) : (
                "Inactive"
              )}
            </dd>
          </>
        )}
        {h.phone && (
          <>
            <dt className="text-zinc-600">Phone</dt>
            <dd className="font-bold">
              <bdi>{h.phone}</bdi>
            </dd>
          </>
        )}
        {h.address && (
          <>
            <dt className="text-zinc-600">Address</dt>
            <dd dir="auto">{h.address}</dd>
          </>
        )}
        {h.flags && h.flags.length > 0 && (
          <>
            <dt className="text-zinc-600">Flags</dt>
            <dd>{h.flags.map((f) => FLAG_LABEL[f]).join(", ")}</dd>
          </>
        )}
        <dt className="text-zinc-600">Registered</dt>
        <dd>
          {formatDateTime(h.createdAt)} · {h.registeredBy}
        </dd>
        <dt className="text-zinc-600">Consent</dt>
        <dd>
          {h.consent
            ? `${h.consent.withdrawnAt ? "Withdrawn" : "Given"} · text ${h.consent.textVersion} · ${formatDateTime(h.consent.givenAt)} · ${h.consent.recordedBy}`
            : "None recorded"}
        </dd>
      </dl>

      {h.notes && (
        <p className="mt-4 rounded-lg bg-[#eef3f9] p-3 text-sm" dir="auto">
          {h.notes}
        </p>
      )}

      {h.members && (
        <section className="mt-5">
          <h2 className="mb-2 text-sm font-bold text-zinc-600">Members</h2>
          <ul className="flex flex-col gap-2">
            {h.members.map((m, i) => (
              <li key={i} className="rounded-xl border-2 border-zinc-200 px-3 py-2">
                <p className="font-bold" dir="auto">
                  {m.name}
                </p>
                <p className="text-sm text-zinc-600">
                  {[RELATION_LABEL[m.relation] ?? m.relation, m.sex && SEX_LABEL[m.sex], m.ageBand && AGE_BAND_LABEL[m.ageBand]].filter(Boolean).join(" · ")}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="mt-5 text-sm text-zinc-600">
        {cardBlockedReason(h)
          ? "No card is printed for a merged or inactive household."
          : `If the family loses the card they can still be found by name or phone${printable ? "." : ", and a coordinator can reprint it."}`}
      </p>

      <div className="mt-4 flex flex-col gap-2">
        {printable && (
          <Link href={`/households/${h.id}/card`} className={ghostButton}>
            {registered === "1" ? "Print card" : "Reprint card"}
          </Link>
        )}
        {registered === "1" && (
          <Link href="/households/new" className={primaryButton}>
            Register next family
          </Link>
        )}
      </div>
    </main>
  );
}
