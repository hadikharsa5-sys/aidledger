import { Suspense } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { beirutDateTime, collectorText, FLAG_NAME } from "@/lib/report-export";
import { getRoundReport } from "@/lib/round-report";
import { requireActor } from "@/lib/session";
import { formatDate, PageHeader, StatusBadge } from "../../ui";

// MH-14: the round report for managers, coordinators and admins, with an
// Excel download. Same numbers as the file: both come from getRoundReport.
export default function RoundReportPage({ params }: PageProps<"/rounds/[id]/report">) {
  return (
    <Suspense fallback={<p className="mx-auto w-full max-w-4xl px-4 py-8 text-zinc-600">Loading…</p>}>
      <RoundReportContent params={params} />
    </Suspense>
  );
}

const th = "px-4 py-2 font-medium";
const num = "px-4 py-1.5 text-right tabular-nums";

async function RoundReportContent({ params }: Pick<PageProps<"/rounds/[id]/report">, "params">) {
  const { id } = await params;
  const actor = await requireActor();
  const res = await getRoundReport(prisma, actor, id);
  if (res.status === 404) notFound();
  if (res.status === 403) {
    return (
      <main className="mx-auto w-full max-w-4xl px-4 py-8">
        <PageHeader title="Round report" back={{ href: `/rounds/${id}`, label: "Round" }} />
        <p className="text-zinc-700">Only managers, coordinators and admins can see reports.</p>
      </main>
    );
  }
  if (res.status === 422) {
    return (
      <main className="mx-auto w-full max-w-4xl px-4 py-8">
        <PageHeader title="Round report" back={{ href: `/rounds/${id}`, label: "Round" }} />
        <p role="alert" className="rounded-md border-2 border-red-800 bg-red-50 p-4 text-sm text-red-950">
          This round&apos;s eligibility rules can&apos;t be read, so the expected households can&apos;t be counted. Fix the rules first.
        </p>
      </main>
    );
  }

  const { round, totals, items, byArea, byVulnerability, receipts } = res.report;
  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-8">
      <PageHeader title={`Report: ${round.name}`} back={{ href: `/rounds/${id}`, label: round.name }}>
        <StatusBadge status={round.status} />
        {/* A plain link: the browser downloads the file the route sends. */}
        <a href={`/api/rounds/${id}/report`} download className="inline-block rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white">
          Download Excel
        </a>
      </PageHeader>

      <p className="mb-4 text-sm text-zinc-600">
        {formatDate(round.date)} · {round.location}. Expected households are the ones the round&apos;s rules select today.
        Cancelled pickups are not counted.
      </p>

      <dl className="mb-8 grid gap-4 rounded-md border border-zinc-200 p-4 sm:grid-cols-3">
        <div>
          <dt className="text-sm text-zinc-600">Expected</dt>
          <dd className="text-2xl font-semibold tabular-nums" data-testid="total-expected">{totals.expected}</dd>
        </div>
        <div>
          <dt className="text-sm text-zinc-600">Reached</dt>
          <dd className="text-2xl font-semibold tabular-nums" data-testid="total-reached">{totals.reached}</dd>
        </div>
        <div>
          <dt className="text-sm text-zinc-600">Reached, of those expected</dt>
          <dd className="text-2xl font-semibold tabular-nums" data-testid="total-reached-expected">{totals.reachedExpected}</dd>
        </div>
      </dl>

      <div className="mb-8 grid gap-6 sm:grid-cols-2">
        <section>
          <h2 className="mb-2 font-semibold">Items handed out</h2>
          {items.length === 0 ? (
            <p className="text-sm text-zinc-600">Nothing handed out yet.</p>
          ) : (
            <table className="w-full rounded-md border border-zinc-200 text-left text-sm">
              <thead className="bg-zinc-50 text-zinc-600">
                <tr>
                  <th className={th}>Item</th>
                  <th className={`${th} text-right`}>Quantity</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.name} className="border-t border-zinc-200">
                    <td className="px-4 py-1.5">{i.name}</td>
                    <td className={num}>{i.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section>
          <h2 className="mb-2 font-semibold">By area</h2>
          {byArea.length === 0 ? (
            <p className="text-sm text-zinc-600">No households expected or reached yet.</p>
          ) : (
            <table className="w-full rounded-md border border-zinc-200 text-left text-sm">
              <thead className="bg-zinc-50 text-zinc-600">
                <tr>
                  <th className={th}>Area</th>
                  <th className={`${th} text-right`}>Expected</th>
                  <th className={`${th} text-right`}>Reached</th>
                </tr>
              </thead>
              <tbody>
                {byArea.map((a) => (
                  <tr key={a.area} className="border-t border-zinc-200">
                    <td className="px-4 py-1.5">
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

      <section className="mb-8">
        <h2 className="mb-1 font-semibold">By vulnerability</h2>
        <p className="mb-2 text-sm text-zinc-600">A household with more than one flag is counted under each of them, so these rows don&apos;t add up to the total.</p>
        <table className="w-full rounded-md border border-zinc-200 text-left text-sm sm:w-1/2">
          <thead className="bg-zinc-50 text-zinc-600">
            <tr>
              <th className={th}>Vulnerability</th>
              <th className={`${th} text-right`}>Expected</th>
              <th className={`${th} text-right`}>Reached</th>
            </tr>
          </thead>
          <tbody>
            {byVulnerability.map((v) => (
              <tr key={v.flag} className="border-t border-zinc-200">
                <td className="px-4 py-1.5">{FLAG_NAME[v.flag]}</td>
                <td className={num}>{v.expected}</td>
                <td className={num}>{v.reached}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="mb-1 font-semibold">
          Proof of receipt: <span className="tabular-nums">{receipts.length}</span>
        </h2>
        <p className="mb-3 text-sm text-zinc-600">One line per pickup, oldest first, by card code. Times are Beirut time.</p>
        {receipts.length > 0 && (
          <div className="max-h-[32rem] overflow-auto rounded-md border border-zinc-200">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-zinc-50 text-zinc-600">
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
                  <tr key={i} className="border-t border-zinc-200">
                    <td className="px-4 py-1.5 font-mono text-xs">{r.householdCode}</td>
                    <td className="whitespace-nowrap px-4 py-1.5">{beirutDateTime(r.recordedAt)}</td>
                    <td className="px-4 py-1.5">{r.volunteer}</td>
                    <td className="px-4 py-1.5">{collectorText(r.collector)}</td>
                    <td className="px-4 py-1.5">{r.point ?? ""}</td>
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
