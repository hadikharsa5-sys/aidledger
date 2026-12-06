import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { authorize } from "@/lib/permissions";
import { recordPickup, type Actor, type Proxy } from "@/lib/pickups";
import { shownProxy, type ShownProxy } from "@/lib/visibility";

// MR-19: pickups recorded on a phone with no signal, sent when the signal is back.
//
// Each one goes through recordPickup, the same as an online pickup, so the
// partial unique index still decides who wins. The phone gives every pickup an
// id (clientId) when Confirm is pressed, so sending it twice records it once.
//
// When recordPickup refuses an offline pickup (the family collected on another
// phone first, the round closed, the household was merged...), the pickup is
// stored as a PickupConflict for the coordinator and logged. It is never
// dropped: the volunteer already handed the items over.

export const MAX_SYNC_BATCH = 100;

export type QueuedPickup = {
  clientId: string;
  roundId: string;
  householdCode: string;
  recordedAt: string; // ISO time on the phone
  point: string | null;
  proxy: Proxy | null;
};

export type SyncOutcome =
  | { clientId: string; outcome: "recorded" }
  | {
      clientId: string;
      outcome: "conflict";
      reason: string;
      household: { headName: string } | null;
      existing: { at: Date; volunteer: string } | null;
    }
  // Not stored on the server: the phone keeps it and tries again later.
  | { clientId: string; outcome: "rejected"; error: string };

export type SyncResult = { status: 200; results: SyncOutcome[] } | { status: 400; error: string } | { status: 403; error: "forbidden" };

const CLIENT_ID = /^[A-Za-z0-9-]{8,100}$/;
// A phone clock a little ahead of the server is fine; further ahead means the
// clock is wrong, so the server's time is used instead.
const CLOCK_SLACK_MS = 5 * 60 * 1000;

function text(v: unknown, max: number): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

function parseItem(raw: unknown, now: Date): { ok: true; item: QueuedPickup & { at: Date } } | { ok: false; clientId: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const clientId = typeof r.clientId === "string" ? r.clientId : "";
  const roundId = text(r.roundId, 100);
  const householdCode = text(r.householdCode, 64);
  const at = new Date(typeof r.recordedAt === "string" ? r.recordedAt : NaN);
  if (!CLIENT_ID.test(clientId) || !roundId || !householdCode || Number.isNaN(at.getTime())) return { ok: false, clientId };
  const p = r.proxy as Record<string, unknown> | null | undefined;
  const proxy = p ? { name: String(p.name ?? "").slice(0, 100), relation: String(p.relation ?? "").slice(0, 50), idOrNote: String(p.idOrNote ?? "").slice(0, 200) } : null;
  return {
    ok: true,
    item: {
      clientId,
      roundId,
      householdCode,
      recordedAt: at.toISOString(),
      at: at.getTime() > now.getTime() + CLOCK_SLACK_MS ? now : at,
      point: text(r.point, 40),
      proxy,
    },
  };
}

/** Sends the phone's queued pickups. Each gets an outcome; one failing doesn't stop the rest. */
export async function syncOfflinePickups(
  db: PrismaClient,
  actor: Actor,
  input: { deviceId: string; pickups: unknown[] },
  now = new Date()
): Promise<SyncResult> {
  const denied = authorize(actor, "pickup.record");
  if (denied) return denied;
  const deviceId = text(input.deviceId, 100);
  if (!deviceId) return { status: 400, error: "device_id_required" };
  if (!Array.isArray(input.pickups) || input.pickups.length > MAX_SYNC_BATCH) {
    return { status: 400, error: `send between 1 and ${MAX_SYNC_BATCH} pickups at a time` };
  }

  const results: SyncOutcome[] = [];
  // One at a time, in the order they were recorded on the phone.
  for (const raw of input.pickups) {
    const parsed = parseItem(raw, now);
    if (!parsed.ok) {
      results.push({ clientId: parsed.clientId, outcome: "rejected", error: "invalid" });
      continue;
    }
    try {
      results.push(await syncOne(db, actor, deviceId, parsed.item));
    } catch {
      results.push({ clientId: parsed.item.clientId, outcome: "rejected", error: "server_error" });
    }
  }
  return { status: 200, results };
}

async function syncOne(db: PrismaClient, actor: Actor, deviceId: string, item: QueuedPickup & { at: Date }): Promise<SyncOutcome> {
  // Sent before, and stored as a conflict then: same answer again.
  const stored = await findConflict(db, actor, item.clientId);
  if (stored) return stored;

  const res = await recordPickup(db, actor, {
    roundId: item.roundId,
    householdCode: item.householdCode,
    point: item.point,
    proxy: item.proxy,
    clientId: item.clientId,
    deviceId,
    recordedAt: item.at,
  });
  if (res.status === 201) return { clientId: item.clientId, outcome: "recorded" };
  // Nothing on the server to attach a conflict to: the phone keeps it.
  if (res.status === 403 || (res.status === 404 && res.error === "round_not_found")) {
    return { clientId: item.clientId, outcome: "rejected", error: res.error };
  }

  const household = await db.household.findFirst({
    where: { code: item.householdCode, organisationId: actor.organisationId },
    select: { id: true, headName: true },
  });
  const existing =
    res.status === 409
      ? await db.pickup.findFirst({
          where: { roundId: item.roundId, voidedAt: null, household: { code: item.householdCode } },
          select: { id: true },
        })
      : null;

  try {
    await db.$transaction(async (tx) => {
      const conflict = await tx.pickupConflict.create({
        data: {
          clientId: item.clientId,
          deviceId,
          roundId: item.roundId,
          householdCode: item.householdCode,
          householdId: household?.id ?? null,
          volunteerId: actor.userId,
          recordedAt: item.at,
          point: item.point,
          proxyName: item.proxy?.name.trim() || null,
          proxyRelation: item.proxy?.relation.trim() || null,
          proxyIdOrNote: item.proxy?.idOrNote.trim() || null,
          reason: res.error,
          existingPickupId: existing?.id ?? null,
        },
      });
      await writeAudit(tx, actor, {
        action: "PICKUP_SYNC_CONFLICT",
        entity: "PickupConflict",
        entityId: conflict.id,
        after: {
          roundId: item.roundId,
          householdCode: item.householdCode,
          reason: res.error,
          recordedAt: item.at.toISOString(),
          deviceId,
          existingPickupId: existing?.id ?? null,
        },
      });
    });
  } catch (err) {
    // The same pickup synced from two tabs at once: the other one stored it.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") throw err;
  }
  return (await findConflict(db, actor, item.clientId)) ?? { clientId: item.clientId, outcome: "rejected", error: "server_error" };
}

async function findConflict(db: PrismaClient, actor: Actor, clientId: string): Promise<SyncOutcome | null> {
  const c = await db.pickupConflict.findFirst({
    where: { clientId, volunteerId: actor.userId, round: { organisationId: actor.organisationId } },
    include: { household: { select: { headName: true } } },
  });
  if (!c) return null;
  const existing = c.existingPickupId
    ? await db.pickup.findUnique({ where: { id: c.existingPickupId }, include: { volunteer: { select: { name: true } } } })
    : null;
  return {
    clientId,
    outcome: "conflict",
    reason: c.reason,
    household: c.household ? { headName: c.household.headName } : null,
    existing: existing ? { at: existing.recordedAt, volunteer: existing.volunteer.name } : null,
  };
}

// ---------------------------------------------------------------------------
// The coordinator's review list

export type ConflictRow = {
  id: string;
  reason: string;
  householdCode: string;
  household: { code: string; headName: string } | null;
  volunteer: string;
  deviceId: string;
  recordedAt: Date;
  syncedAt: Date;
  point: string | null;
  proxy: ShownProxy | null;
  existing: { at: Date; volunteer: string; point: string | null } | null;
  resolved: { at: Date; by: string; note: string } | null;
};

/** Every offline pickup of the round the server couldn't record, open ones first. */
export async function listPickupConflicts(
  db: PrismaClient,
  actor: Actor,
  roundId: string
): Promise<{ status: 200; open: number; conflicts: ConflictRow[] } | { status: 403; error: "forbidden" } | { status: 404; error: "round_not_found" }> {
  const denied = authorize(actor, "round.viewExpected");
  if (denied) return denied;
  const round = await db.round.findFirst({ where: { id: roundId, organisationId: actor.organisationId }, select: { id: true } });
  if (!round) return { status: 404, error: "round_not_found" };

  const rows = await db.pickupConflict.findMany({
    where: { roundId },
    orderBy: [{ resolvedAt: { sort: "desc", nulls: "first" } }, { recordedAt: "asc" }],
    include: {
      household: { select: { code: true, headName: true } },
      volunteer: { select: { name: true } },
      resolvedBy: { select: { name: true } },
    },
  });
  const existingIds = rows.map((r) => r.existingPickupId).filter((x): x is string => !!x);
  const existing = new Map(
    (
      await db.pickup.findMany({
        where: { id: { in: existingIds } },
        include: { volunteer: { select: { name: true } } },
      })
    ).map((p) => [p.id, p])
  );

  return {
    status: 200,
    open: rows.filter((r) => !r.resolvedAt).length,
    conflicts: rows.map((r) => {
      const e = r.existingPickupId ? existing.get(r.existingPickupId) : undefined;
      return {
        id: r.id,
        reason: r.reason,
        householdCode: r.householdCode,
        household: r.household,
        volunteer: r.volunteer.name,
        deviceId: r.deviceId,
        recordedAt: r.recordedAt,
        syncedAt: r.createdAt,
        point: r.point,
        proxy: shownProxy(actor.role, r),
        existing: e ? { at: e.recordedAt, volunteer: e.volunteer.name, point: e.point } : null,
        resolved: r.resolvedAt ? { at: r.resolvedAt, by: r.resolvedBy?.name ?? "", note: r.resolutionNote ?? "" } : null,
      };
    }),
  };
}

/**
 * The coordinator has dealt with a conflict (voided the other pickup, spoken
 * to the family...). A note saying what was done is required and logged.
 */
export async function resolvePickupConflict(
  db: PrismaClient,
  actor: Actor,
  input: { conflictId: string; note: string }
): Promise<{ status: 200 } | { status: 400 | 403 | 404; error: string }> {
  const denied = authorize(actor, "pickup.void");
  if (denied) return denied;
  const note = input.note?.trim().slice(0, 500);
  if (!note) return { status: 400, error: "note_required" };

  return db.$transaction(async (tx) => {
    const res = await tx.pickupConflict.updateMany({
      where: { id: input.conflictId, resolvedAt: null, round: { organisationId: actor.organisationId } },
      data: { resolvedAt: new Date(), resolvedById: actor.userId, resolutionNote: note },
    });
    if (res.count === 0) return { status: 404 as const, error: "conflict_not_found_or_resolved" };
    await writeAudit(tx, actor, { action: "PICKUP_CONFLICT_RESOLVED", entity: "PickupConflict", entityId: input.conflictId, after: { note } });
    return { status: 200 as const };
  });
}
