import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { AuditAction } from "@/lib/audit";
import { authorize } from "@/lib/permissions";
import type { Actor } from "@/lib/pickups";

// Audit log viewer (AH-19). Admins, managers and coordinators can read it,
// volunteers can't. Nobody can change or delete an entry. Only admins can
// export it as CSV.
// AuditLog has no organisation column, so entries are scoped through the user
// who made the change.

export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  HOUSEHOLD_CREATED: "Household registered",
  HOUSEHOLD_UPDATED: "Household edited",
  CONSENT_WITHDRAWN: "Consent withdrawn",
  DUPLICATE_MERGED: "Households merged",
  DUPLICATE_DISMISSED: "Marked not a duplicate",
  ROUND_CREATED: "Round created",
  ROUND_UPDATED: "Round edited",
  ROUND_STATUS_CHANGED: "Round opened or closed",
  PICKUP_RECORDED: "Pickup recorded",
  PICKUP_VOIDED: "Pickup voided",
  PICKUP_SYNC_CONFLICT: "Offline pickup conflict",
  PICKUP_CONFLICT_RESOLVED: "Pickup conflict resolved",
  USER_CREATED: "User created",
  USER_DEACTIVATED: "User deactivated",
  ROLE_CHANGED: "Role changed",
};

export const PAGE_SIZE = 50;

export type AuditFilters = { action?: string; userId?: string; from?: string; to?: string; page?: number };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Dates in the filter are Beirut calendar days (UTC+2, or +3 in summer).
function beirutMidnight(day: string): Date {
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Beirut", timeZoneName: "longOffset" })
    .formatToParts(new Date(`${day}T12:00:00Z`))
    .find((p) => p.type === "timeZoneName")
    ?.value.match(/GMT([+-]\d{2}):(\d{2})/);
  return new Date(`${day}T00:00:00${offset ? `${offset[1]}:${offset[2]}` : "+02:00"}`);
}
const nextDay = (day: string) => new Date(new Date(`${day}T12:00:00Z`).getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

function where(actor: Actor, f: AuditFilters): Prisma.AuditLogWhereInput {
  const createdAt: Prisma.DateTimeFilter = {};
  if (f.from && DATE.test(f.from)) createdAt.gte = beirutMidnight(f.from);
  if (f.to && DATE.test(f.to)) createdAt.lt = beirutMidnight(nextDay(f.to));
  return {
    user: { organisationId: actor.organisationId },
    ...(f.action && f.action in AUDIT_ACTION_LABEL ? { action: f.action } : {}),
    ...(f.userId ? { userId: f.userId } : {}),
    ...(createdAt.gte || createdAt.lt ? { createdAt } : {}),
  };
}

/** One page of entries, newest first, with the organisation's users for the filter. */
export async function listAudit(db: PrismaClient, actor: Actor, filters: AuditFilters = {}) {
  const denied = authorize(actor, "audit.view");
  if (denied) return denied;

  const page = Math.max(1, Math.floor(filters.page ?? 1));
  const [rows, total, users] = await Promise.all([
    db.auditLog.findMany({
      where: where(actor, filters),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { user: { select: { name: true, role: true } } },
    }),
    db.auditLog.count({ where: where(actor, filters) }),
    db.user.findMany({ where: { organisationId: actor.organisationId }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } }),
  ]);

  return {
    status: 200 as const,
    page,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    total,
    users,
    canExport: actor.role === "ADMIN",
    entries: rows.map((r) => ({
      id: r.id,
      at: r.createdAt,
      user: r.user.name,
      role: r.user.role,
      action: r.action,
      label: AUDIT_ACTION_LABEL[r.action as AuditAction] ?? r.action,
      entity: r.entity,
      entityId: r.entityId,
      before: r.before,
      after: r.after,
    })),
  };
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  // Quote everything; a leading = + - @ tab or CR is prefixed so spreadsheets don't run it as a formula.
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

const EXPORT_LIMIT = 50_000;

/** Every entry matching the filters as CSV (newest first, at most 50,000 rows). Admins only. */
export async function exportAuditCsv(db: PrismaClient, actor: Actor, filters: AuditFilters = {}) {
  if (actor.role !== "ADMIN") return { status: 403 as const, error: "forbidden" as const };
  const rows = await db.auditLog.findMany({
    where: where(actor, filters),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: EXPORT_LIMIT + 1,
    include: { user: { select: { name: true, role: true } } },
  });
  const header = ["time", "user", "role", "action", "entity", "entity_id", "before", "after"];
  const truncated = rows.length > EXPORT_LIMIT;
  const lines = rows.slice(0, EXPORT_LIMIT).map((r) => [r.createdAt.toISOString(), r.user.name, r.user.role, r.action, r.entity, r.entityId, r.before, r.after].map(csvCell).join(","));
  // Say so in the file when the limit cut it short, rather than dropping rows silently.
  if (truncated) lines.push(csvCell(`Only the newest ${EXPORT_LIMIT} entries are included. Narrow the dates to export the rest.`));
  return { status: 200 as const, csv: [header.join(","), ...lines].join("\r\n") + "\r\n" };
}
