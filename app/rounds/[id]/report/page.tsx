import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { prisma } from "@/lib/db";
import { beirutDateTime, collectorText, FLAG_NAME } from "@/lib/report-export";
import { getRoundReport } from "@/lib/round-report";
import { requireActor } from "@/lib/session";
import { formatDate, PageHeader, StatusBadge } from "../../ui";
import { buttonClass, cardClass, Loading, rowClass, StatTile, tableWrapClass, thClass } from "../../../ui";

// MH-14: the round report for managers, coordinators and admins, with an
// Excel download. Same numbers as the file: both come from getRoundReport.
export default function RoundReportPage({ params }: PageProps<"/rounds/[id]/report">) {
  return (
    <Suspense fallback={<Loading />}>
      <RoundReportContent params={params} />
    </Suspense>
  );
}

const th = thClass;
const num = "py-2.5 pl-4 text-right tabular-nums";

async function RoundReportContent({ params }: Pick<PageProps<"/rounds/[id]/report">, "params">) {
  const { id } = await params;
  const actor = await requireActor();
  const res = await getRoundReport(prisma, actor, id);
  if (res.status === 404) notFound();
  if (res.status === 403) {
    return (
      <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
        <PageHeader title="Round report" back={{ href: `/rounds/${id}`, label: "Round" }} />
        <p className="text-ink-2">Only managers, coordinators and admins can see reports.</p>
      </main>
    );
  }
  if (res.status === 422) {
    return (
      <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
        <PageHeader title="Round report" back={{ href: `/rounds/${id}`, label: "Round" }} />
        <p role="alert" className="rounded-md border border-danger/30 bg-danger-subtle p-4 text-sm text-danger">
          This round&apos;s eligibility rules can&apos;t be read, so the expected households can&apos;t be counted. Fix the rules first.
        </p>
      </main>
    );
  }

  const { round, totals, items, byArea, byVulnerability, receipts } = res.report;
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
      <PageHeader
        title={`Report: ${round.name}`}
        badge={<StatusBadge status={round.status} />}
        subtitle={
          <>
            {formatDate(round.date)} · {round.location}. Expected households are the ones the round&apos;s rules select today. Cancelled pickups
            are not counted.
          </>
        }
        back={{ href: `/rounds/${id}`, label: round.name }}
      >
        {/* A plain link: the browser downloads the file the route sends. */}
        <a href={`/api/rounds/${id}/report`} download className={buttonClass}>
          <Download className="size-4" aria-hidden />
          Download Excel
        </a>
      </PageHeader>

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatTile label="Households expected" value={<span data-testid="total-expected">{totals.expected}</span>} />
        <StatTile label="Households reached" value={<span data-testid="total-reached">{totals.reached}</span>} />
        <StatTile
          label="Reached, of those expected"
          value={<span data-testid="total-reached-expected">{totals.reachedExpected}</span>}
          hint={totals.expected ? `${Math.round((totals.reachedExpected / totals.expected) * 100)}% of expected` : undefined}
        />
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <section className={`${cardClass} p-5`}>
          <h2 className="mb-3 text-lg font-semibold">Items handed out</h2>
          {items.length === 0 ? (
            <p className="text-sm text-ink-2">Nothing handed out yet.</p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th className={`${th} pl-0`}>Item</th>
                  <th className={`${th} text-right`}>Quantity</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.name} className={rowClass}>
                    <td className="py-2.5 pr-4">{i.name}</td>
                    <td className={num}>{i.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className={`${cardClass} p-5`}>
          <h2 className="mb-3 text-lg font-semibold">By area</h2>
          {byArea.length === 0 ? (
            <p className="text-sm text-ink-2">No households expected or reached yet.</p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th className={`${th} pl-0`}>Area</th>
                  <th className={`${th} text-right`}>Expected</th>
                  <th className={`${th} text-right`}>Reached</th>
                </tr>
              </thead>
              <tbody>
                {byArea.map((a) => (
                  <tr key={a.area} className={rowClass}>
                    <td className="py-2.5 pr-4">
                      <bdi>{a.area}</bdi>
                    </td>
                    <td className={num}>{a.expected}</td>
                    <td className={num}>{a.reached}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section className={`${cardClass} mb-6 p-5`}>
        <h2 className="mb-1 text-lg font-semibold">By vulnerability</h2>
        <p className="mb-2 text-sm text-ink-2">A household with more than one flag is counted under each of them, so these rows don&apos;t add up to the total.</p>
        <table className="w-full text-left text-sm lg:w-1/2">
          <thead>
            <tr>
              <th className={`${th} pl-0`}>Vulnerability</th>
              <th className={`${th} text-right`}>Expected</th>
              <th className={`${th} text-right`}>Reached</th>
            </tr>
          </thead>
          <tbody>
            {byVulnerability.map((v) => (
              <tr key={v.flag} className={rowClass}>
                <td className="py-2.5 pr-4">{FLAG_NAME[v.flag]}</td>
                <td className={num}>{v.expected}</td>
                <td className={num}>{v.reached}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="mb-1 text-lg font-semibold">
          Proof of receipt: <span className="tabular-nums">{receipts.length}</span>
        </h2>
        <p className="mb-3 text-sm text-ink-2">One line per pickup, oldest first, by card code. Times are Beirut time.</p>
        {receipts.length > 0 && (
          <div className={`${tableWrapClass} max-h-[32rem] overflow-y-auto`}>
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-surface">
                <tr>
                  <th className={th}>Card code</th>
                  <th className={th}>When</th>
                  <th className={th}>Volunteer</th>
                  <th className={th}>Collected by</th>
                  <th className={th}>Point</th>
                </tr>
              </thead>
              <tbody>
                {receipts.map((r, i) => (
                  <tr key={i} className={rowClass}>
                    <td className="px-4 py-2.5 font-mono text-xs">{r.householdCode}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">{beirutDateTime(r.recordedAt)}</td>
                    <td className="px-4 py-2.5">{r.volunteer}</td>
                    <td className="px-4 py-2.5">{collectorText(r.collector)}</td>
                    <td className="px-4 py-2.5">{r.point ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
