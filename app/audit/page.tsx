import { Suspense } from "react";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { AUDIT_ACTION_LABEL, listAudit, type AuditFilters } from "@/lib/audit-view";
import { requireActor } from "@/lib/session";
import { formatDateTime, inputClass, labelClass, PageHeader } from "../households/ui";

export default function AuditPage({ searchParams }: PageProps<"/audit">) {
  return (
    <Suspense fallback={<p className="mx-auto w-full max-w-3xl px-4 py-8 text-zinc-600">Loading…</p>}>
      <AuditPageContent searchParams={searchParams} />
    </Suspense>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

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
      <main className="mx-auto w-full max-w-3xl px-4 py-6">
        <PageHeader title="Audit log" />
        <p className="text-zinc-700">You don&apos;t have access to the audit log.</p>
      </main>
    );
  }

  const query = (extra: Record<string, string | number>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ action: filters.action, user: filters.userId, from: filters.from, to: filters.to, ...extra })) if (v) q.set(k, String(v));
    return q.toString();
  };

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6">
      <PageHeader title="Audit log" subtitle="Who did what, and when. Entries can't be changed or deleted." />

      <form method="get" className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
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
        <div className="col-span-2 flex gap-2 sm:col-span-4">
          <button type="submit" className="rounded-lg bg-[#14508a] px-4 py-2 font-bold text-white">
            Filter
          </button>
          <Link href="/audit" className="rounded-lg border-2 border-zinc-300 px-4 py-2 font-bold">
            Clear
          </Link>
          {r.canExport && (
            <a href={`/audit/export?${query({})}`} className="ml-auto rounded-lg border-2 border-zinc-900 px-4 py-2 font-bold">
              Export CSV
            </a>
          )}
        </div>
      </form>

      <p className="mb-2 text-sm text-zinc-600">
        {r.total} {r.total === 1 ? "entry" : "entries"}
      </p>
      {r.entries.length === 0 ? (
        <p className="text-zinc-600">No entries match these filters.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {r.entries.map((e) => {
            const link = ENTITY_LINK[e.entity]?.(e.entityId);
            return (
              <li key={e.id} className="rounded-xl border-2 border-zinc-200 px-3 py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="font-bold">{e.label}</p>
                  <p className="text-sm text-zinc-600">{formatDateTime(e.at)}</p>
                </div>
                <p className="text-sm text-zinc-700">
                  {e.user} · {e.role.toLowerCase()} ·{" "}
                  {link ? (
                    <Link href={link} className="text-[#14508a] underline">
                      {e.entity} {e.entityId.slice(-6)}
                    </Link>
                  ) : (
                    `${e.entity} ${e.entityId.slice(-6)}`
                  )}
                </p>
                {(e.before !== null || e.after !== null) && (
                  <details className="mt-1 text-sm">
                    <summary className="cursor-pointer text-zinc-600">Details</summary>
                    <div className="mt-1 grid gap-2 sm:grid-cols-2">
                      {e.before !== null && (
                        <pre className="overflow-x-auto rounded bg-zinc-50 p-2 text-xs">
                          <b>Before</b>
                          {"\n"}
                          {JSON.stringify(e.before, null, 2)}
                        </pre>
                      )}
                      {e.after !== null && (
                        <pre className="overflow-x-auto rounded bg-zinc-50 p-2 text-xs">
                          <b>After</b>
                          {"\n"}
                          {JSON.stringify(e.after, null, 2)}
                        </pre>
                      )}
                    </div>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {r.pages > 1 && (
        <nav className="mt-4 flex items-center justify-between text-sm font-bold">
          {r.page > 1 ? <Link href={`/audit?${query({ page: r.page - 1 })}`}>← Newer</Link> : <span />}
          <span className="text-zinc-600">
            Page {r.page} of {r.pages}
          </span>
          {r.page < r.pages ? <Link href={`/audit?${query({ page: r.page + 1 })}`}>Older →</Link> : <span />}
        </nav>
      )}
    </main>
  );
}
