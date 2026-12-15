import { Suspense } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import { prisma } from "@/lib/db";
import { AUDIT_ACTION_LABEL, listAudit, type AuditFilters } from "@/lib/audit-view";
import { requireActor } from "@/lib/session";
import { formatDateTime, inputClass, labelClass, PageHeader } from "../households/ui";
import { Badge, buttonClass, cardClass, Loading, rowClass, secondaryButtonClass, tableWrapClass, thClass, type Tone } from "../ui";

export default function AuditPage({ searchParams }: PageProps<"/audit">) {
  return (
    <Suspense fallback={<Loading />}>
      <AuditPageContent searchParams={searchParams} />
    </Suspense>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const ACTION_TONE: Record<string, Tone> = {
  PICKUP_RECORDED: "success",
  PICKUP_VOIDED: "danger",
  PICKUP_SYNC_CONFLICT: "warning",
  DUPLICATE_MERGED: "brand",
  ROUND_CREATED: "info",
  ROUND_UPDATED: "info",
  ROUND_STATUS_CHANGED: "info",
  CONSENT_WITHDRAWN: "warning",
  USER_DEACTIVATED: "danger",
  ROLE_CHANGED: "info",
};

const ENTITY_LINK: Record<string, (id: string) => string> = {
  Household: (id) => `/households/${id}`,
  DuplicateCandidate: (id) => `/duplicates/${id}`,
  Round: (id) => `/rounds/${id}`,
};

async function AuditPageContent({ searchParams }: Pick<PageProps<"/audit">, "searchParams">) {
  const actor = await requireActor();
  const sp = await searchParams;
  const filters: AuditFilters = { action: one(sp.action), userId: one(sp.user), from: one(sp.from), to: one(sp.to), page: Number(one(sp.page)) || 1 };
  const r = await listAudit(prisma, actor, filters);
  if (r.status !== 200) {
    return (
      <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
        <PageHeader title="Audit log" />
        <p className="text-ink-2">You don&apos;t have access to the audit log.</p>
      </main>
    );
  }

  const query = (extra: Record<string, string | number>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ action: filters.action, user: filters.userId, from: filters.from, to: filters.to, ...extra }))
      if (v) q.set(k, String(v));
    return q.toString();
  };

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
      <PageHeader title="Audit log" subtitle="Who did what, and when. Entries can't be changed or deleted.">
        {r.canExport && (
          <a href={`/audit/export?${query({})}`} className={secondaryButtonClass}>
            <Download className="size-4" aria-hidden />
            Export CSV
          </a>
        )}
      </PageHeader>

      <form method="get" className={`${cardClass} mb-4 grid grid-cols-2 items-end gap-3 p-4 lg:grid-cols-[1fr_1fr_1fr_1fr_auto]`}>
        <label className={labelClass}>
          Action
          <select name="action" defaultValue={filters.action} className={inputClass}>
            <option value="">All</option>
            {Object.entries(AUDIT_ACTION_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          User
          <select name="user" defaultValue={filters.userId} className={inputClass}>
            <option value="">Everyone</option>
            {r.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <label className={labelClass}>
          From
          <input type="date" name="from" defaultValue={filters.from} className={inputClass} />
        </label>
        <label className={labelClass}>
          To
          <input type="date" name="to" defaultValue={filters.to} className={inputClass} />
        </label>
        <div className="col-span-2 flex gap-2 lg:col-span-1">
          <button type="submit" className={`${buttonClass} py-3`}>
            Filter
          </button>
          <Link href="/audit" className={`${secondaryButtonClass} py-3`}>
            Clear
          </Link>
        </div>
      </form>

      <p className="mb-2 text-sm text-ink-2">
        {r.total} {r.total === 1 ? "entry" : "entries"}
      </p>
      {r.entries.length === 0 ? (
        <p className={`${cardClass} border-dashed p-6 text-center text-ink-2`}>No entries match these filters.</p>
      ) : (
        <div className={tableWrapClass}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th className={thClass}>Time</th>
                <th className={thClass}>Who</th>
                <th className={thClass}>Action</th>
                <th className={thClass}>Record</th>
                <th className={thClass}>Details</th>
              </tr>
            </thead>
            <tbody>
              {r.entries.map((e) => {
                const link = ENTITY_LINK[e.entity]?.(e.entityId);
                return (
                  <tr key={e.id} className={`${rowClass} align-top`}>
                    <td className="whitespace-nowrap px-4 py-3">{formatDateTime(e.at)}</td>
                    <td className="px-4 py-3">
                      {e.user} <span className="text-ink-2">· {e.role.charAt(0) + e.role.slice(1).toLowerCase()}</span>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={ACTION_TONE[e.action] ?? "neutral"}>{e.label}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {link ? (
                        <Link href={link} className="text-brand hover:underline">
                          {e.entity} {e.entityId.slice(-6)}
                        </Link>
                      ) : (
                        `${e.entity} ${e.entityId.slice(-6)}`
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {e.before !== null || e.after !== null ? (
                        <details>
                          <summary className="cursor-pointer text-ink-2">Before and after</summary>
                          <div className="mt-2 grid gap-2 xl:grid-cols-2">
                            {e.before !== null && (
                              <pre className="overflow-x-auto rounded-md bg-canvas p-2 text-xs">
                                <b>Before</b>
                                {"\n"}
                                {JSON.stringify(e.before, null, 2)}
                              </pre>
                            )}
                            {e.after !== null && (
                              <pre className="overflow-x-auto rounded-md bg-canvas p-2 text-xs">
                                <b>After</b>
                                {"\n"}
                                {JSON.stringify(e.after, null, 2)}
                              </pre>
                            )}
                          </div>
                        </details>
                      ) : (
                        <span className="text-muted">None</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {r.pages > 1 && (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-between text-sm font-medium">
          {r.page > 1 ? (
            <Link href={`/audit?${query({ page: r.page - 1 })}`} className={secondaryButtonClass}>
              ← Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-ink-2">
            Page {r.page} of {r.pages}
          </span>
          {r.page < r.pages ? (
            <Link href={`/audit?${query({ page: r.page + 1 })}`} className={secondaryButtonClass}>
              Older →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </main>
  );
}
