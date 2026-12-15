import { exportAuditCsv } from "@/lib/audit-view";
import { prisma } from "@/lib/db";
import { currentActor } from "@/lib/session";

// CSV export of the audit log, with the same filters as the page (AH-19). Admins only.
export async function GET(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  const actor = await currentActor();
  if (!actor) return new Response("Unauthorised", { status: 401, headers });
  const q = new URL(req.url).searchParams;
  const result = await exportAuditCsv(prisma, actor, {
    action: q.get("action") ?? undefined,
    userId: q.get("user") ?? undefined,
    from: q.get("from") ?? undefined,
    to: q.get("to") ?? undefined,
  });
  if (result.status !== 200) return new Response("Forbidden", { status: 403, headers });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(result.csv, {
    headers: { ...headers, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="audit-log-${day}.csv"` },
  });
}
