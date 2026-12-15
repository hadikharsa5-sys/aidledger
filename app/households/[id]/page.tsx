import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check, Printer } from "lucide-react";
import { prisma } from "@/lib/db";
import { canPrintCard, cardBlockedReason } from "@/lib/household-code";
import { getHousehold } from "@/lib/households";
import { requireActor } from "@/lib/session";
import { AGE_BAND_LABEL, FLAG_LABEL, formatDateTime, ghostButton, PageHeader, primaryButton, RELATION_LABEL, SEX_LABEL } from "../ui";
import { Badge, cardClass, Loading } from "../../ui";

export default function HouseholdPage({ params, searchParams }: PageProps<"/households/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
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
    <main className="mx-auto w-full max-w-2xl px-4 py-6 md:px-8 md:py-8">
      {registered === "1" ? (
        <div className="mb-5 rounded-lg bg-success px-5 py-6 text-white">
          <div className="mb-3 grid size-14 place-items-center rounded-full bg-white/20">
            <Check className="size-8" aria-hidden />
          </div>
          <h1 className="text-2xl font-medium">Household registered</h1>
          <p className="mt-1 text-lg">Give the family their card</p>
          {review === "1" && <p className="mt-3 rounded-md bg-white/15 px-3 py-2 font-medium">Sent to a coordinator to check for a duplicate</p>}
        </div>
      ) : (
        <PageHeader title="Household" back={{ href: "/", label: "Home" }} />
      )}

      <section className={`${cardClass} p-5`}>
        <div className="flex items-start justify-between gap-3">
          <p className="text-[22px] font-semibold leading-[30px]" dir="auto">
            {h.headName}
          </p>
          <Badge>{h.code}</Badge>
        </div>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 text-base">
          <dt className="text-ink-2">Code</dt>
          <dd className="font-mono font-medium">{h.code}</dd>
          <dt className="text-ink-2">People</dt>
          <dd className="font-medium">
            {h.size} · {h.area}
          </dd>
          {h.status !== "ACTIVE" && (
            <>
              <dt className="text-ink-2">Status</dt>
              <dd className="font-medium">
                {h.status === "MERGED" && h.mergedInto ? (
                  <>
                    Merged into{" "}
                    <Link href={`/households/${h.mergedInto.id}`} className="text-brand underline">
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
              <dt className="text-ink-2">Phone</dt>
              <dd className="font-medium">
                <bdi>{h.phone}</bdi>
              </dd>
            </>
          )}
          {h.address && (
            <>
              <dt className="text-ink-2">Address</dt>
              <dd dir="auto">{h.address}</dd>
            </>
          )}
          {h.flags && h.flags.length > 0 && (
            <>
              <dt className="text-ink-2">Flags</dt>
              <dd>{h.flags.map((f) => FLAG_LABEL[f]).join(", ")}</dd>
            </>
          )}
          <dt className="text-ink-2">Registered</dt>
          <dd>
            {formatDateTime(h.createdAt)} · {h.registeredBy}
          </dd>
          <dt className="text-ink-2">Consent</dt>
          <dd>
            {h.consent
              ? `${h.consent.withdrawnAt ? "Withdrawn" : "Given"} · text ${h.consent.textVersion} · ${formatDateTime(h.consent.givenAt)} · ${h.consent.recordedBy}`
              : "None recorded"}
          </dd>
        </dl>
      </section>

      {h.notes && (
        <p className="mt-4 rounded-md bg-brand-subtle px-4 py-3 text-sm" dir="auto">
          {h.notes}
        </p>
      )}

      {h.members && (
        <section className={`${cardClass} mt-4 p-5`}>
          <h2 className="mb-2 text-lg font-semibold">Members</h2>
          <ul className="divide-y divide-line">
            {h.members.map((m, i) => (
              <li key={i} className="py-2.5">
                <p className="font-medium" dir="auto">
                  {m.name}
                </p>
                <p className="text-sm text-ink-2">
                  {[RELATION_LABEL[m.relation] ?? m.relation, m.sex && SEX_LABEL[m.sex], m.ageBand && AGE_BAND_LABEL[m.ageBand]]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="mt-5 text-sm text-ink-2">
        {cardBlockedReason(h)
          ? "No card is printed for a merged or inactive household."
          : `If the family loses the card they can still be found by name or phone${printable ? "." : ", and a coordinator can reprint it."}`}
      </p>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {printable && (
          <Link href={`/households/${h.id}/card`} className={ghostButton}>
            <Printer className="size-5" aria-hidden />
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
