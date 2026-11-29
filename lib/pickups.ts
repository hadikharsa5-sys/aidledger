import { Prisma, type PrismaClient, type Role } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { checkEligibility, readRoundEligibility, type IneligibleReason } from "@/lib/eligibility";
import { authorize } from "@/lib/permissions";

// Re-exported so existing imports from "@/lib/pickups" keep working.
export { checkEligibility, type Eligibility } from "@/lib/eligibility";

// Recording and voiding pickups (MR-12, MR-14, MR-16).
// These take the acting user explicitly so they can be tested without a
// session; the server actions that call them get the actor from auth.

// organisationId is the caller's own organisation (from their session).
// Every query below is scoped to it, so one NGO can never touch another's data.
export type Actor = { userId: string; role: Role; organisationId: string };

export type Proxy = { name: string; relation: string; idOrNote: string };

export type PickupResult =
  | { status: 201; pickupId: string; householdId: string }
  | {
      status: 409;
      error: "already_collected";
      existing: { at: Date; volunteer: string; point: string | null; proxy: Proxy | null };
    }
  | { status: 400; error: "proxy_incomplete" }
  | { status: 403; error: "forbidden" }
  | { status: 404; error: "household_not_found" | "round_not_found" }
  | { status: 422; error: "round_not_open" | "household_merged" | "household_inactive" | "invalid_eligibility" }
  | { status: 422; error: "not_eligible"; reason: IneligibleReason };

/**
 * Record that a household collected its items in a round.
 *
 * There is deliberately NO "has this household already collected?" query
 * before the insert. Two volunteers scanning the same card at the same moment
 * would both see "no" and both insert. Instead we insert once and let the
 * partial unique index "Pickup_one_per_household_per_round" reject the second
 * one (Prisma error P2002), which we turn into a 409 with who/when.
 * The audit row is written in the same transaction as the pickup.
 */
export async function recordPickup(
  db: PrismaClient,
  actor: Actor,
  input: { roundId: string; householdCode: string; point?: string | null; proxy?: Proxy | null }
): Promise<PickupResult> {
  const denied = authorize(actor, "pickup.record");
  if (denied) return denied;

  const proxy = input.proxy ? normaliseProxy(input.proxy) : null;
  if (input.proxy && !proxy) return { status: 400, error: "proxy_incomplete" };

  // Only rounds and households of the caller's own organisation are visible.
  // Another NGO's round or household looks exactly like one that doesn't exist (404),
  // so the response doesn't reveal what other organisations have.
  const round = await db.round.findFirst({
    where: { id: input.roundId, organisationId: actor.organisationId },
    include: { items: true },
  });
  if (!round) return { status: 404, error: "round_not_found" };
  if (round.status !== "OPEN") return { status: 422, error: "round_not_open" };

  const household = await db.household.findFirst({
    where: { code: input.householdCode, organisationId: actor.organisationId },
    include: { _count: { select: { members: true } } },
  });
  if (!household) return { status: 404, error: "household_not_found" };
  if (household.status === "MERGED") return { status: 422, error: "household_merged" };
  if (household.status === "INACTIVE") return { status: 422, error: "household_inactive" };

  // Rules that can't be read must not mean "everyone qualifies".
  const rules = readRoundEligibility(round.eligibility);
  if (!rules.ok) return { status: 422, error: "invalid_eligibility" };

  const failed = checkEligibility(rules.rules, {
    area: household.area,
    flags: household.vulnerabilityFlags,
    size: household._count.members,
  });
  if (failed) return { status: 422, error: "not_eligible", reason: failed };

  const itemsGiven = round.items.map((i) => ({ itemId: i.id, name: i.name, quantity: i.quantityPerHousehold }));

  try {
    const pickup = await db.$transaction(async (tx) => {
      const created = await tx.pickup.create({
        data: {
          roundId: round.id,
          householdId: household.id,
          volunteerId: actor.userId,
          itemsGiven,
          point: input.point?.trim() || null,
          proxyName: proxy?.name ?? null,
          proxyRelation: proxy?.relation ?? null,
          proxyIdOrNote: proxy?.idOrNote ?? null,
        },
      });
      await writeAudit(tx, actor, {
        action: "PICKUP_RECORDED",
        entity: "Pickup",
        entityId: created.id,
        after: { roundId: round.id, householdId: household.id, itemsGiven, proxy },
      });
      return created;
    });
    return { status: 201, pickupId: pickup.id, householdId: household.id };
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") throw err;
    // Lost the race, or a genuine second visit: say who got there first.
    const existing = await db.pickup.findFirst({
      where: { roundId: round.id, householdId: household.id, voidedAt: null },
      include: { volunteer: { select: { name: true } } },
    });
    if (!existing) throw err; // the winning pickup was voided in the meantime; let the caller retry
    return {
      status: 409,
      error: "already_collected",
      existing: {
        at: existing.recordedAt,
        volunteer: existing.volunteer.name,
        point: existing.point,
        proxy: existing.proxyName
          ? { name: existing.proxyName, relation: existing.proxyRelation ?? "", idOrNote: existing.proxyIdOrNote ?? "" }
          : null,
      },
    };
  }
}

/** MR-14: a proxy needs a name, a relation, and an ID number or a note. */
function normaliseProxy(p: Proxy): Proxy | null {
  const name = p.name?.trim();
  const relation = p.relation?.trim();
  const idOrNote = p.idOrNote?.trim();
  return name && relation && idOrNote ? { name, relation, idOrNote } : null;
}

export type PickupRow = {
  id: string;
  recordedAt: Date;
  household: { code: string; headName: string };
  volunteer: string;
  point: string | null;
  proxy: Proxy | null;
  voided: { at: Date; by: string; reason: string } | null;
};

const PICKUP_LIST_LIMIT = 200;

/**
 * The pickups of one round, newest first, voided ones included so the history
 * stays visible (MR-16). Same people who can see the expected list.
 */
export async function listPickups(
  db: PrismaClient,
  actor: Actor,
  roundId: string
): Promise<{ status: 200; pickups: PickupRow[]; total: number } | { status: 403 | 404; error: string }> {
  const denied = authorize(actor, "round.viewExpected");
  if (denied) return denied;
  const round = await db.round.findFirst({ where: { id: roundId, organisationId: actor.organisationId }, select: { id: true } });
  if (!round) return { status: 404, error: "round_not_found" };

  const [rows, total] = await Promise.all([
    db.pickup.findMany({
      where: { roundId },
      orderBy: { recordedAt: "desc" },
      take: PICKUP_LIST_LIMIT,
      include: {
        household: { select: { code: true, headName: true } },
        volunteer: { select: { name: true } },
        voidedBy: { select: { name: true } },
      },
    }),
    db.pickup.count({ where: { roundId } }),
  ]);
  return {
    status: 200,
    total,
    pickups: rows.map((p) => ({
      id: p.id,
      recordedAt: p.recordedAt,
      household: p.household,
      volunteer: p.volunteer.name,
      point: p.point,
      proxy: p.proxyName ? { name: p.proxyName, relation: p.proxyRelation ?? "", idOrNote: p.proxyIdOrNote ?? "" } : null,
      voided: p.voidedAt ? { at: p.voidedAt, by: p.voidedBy?.name ?? "", reason: p.voidReason ?? "" } : null,
    })),
  };
}

/**
 * Void a pickup recorded by mistake (MR-16). Coordinator or Admin only,
 * reason required. Voided pickups are ignored by the unique index, so the
 * household can then collect again.
 *
 * Only while the round is OPEN. A Closed round's numbers feed donor reports,
 * so they don't change after the day; a correction after closing means
 * reopening the round, which is audited. The round's row is locked (FOR SHARE)
 * first, so a void and a close running at the same moment go one after the
 * other: the void either finishes before the close, or sees the round closed.
 */
export async function voidPickup(
  db: PrismaClient,
  actor: Actor,
  input: { pickupId: string; reason: string }
): Promise<{ status: 200 } | { status: 400 | 403 | 404; error: string } | { status: 409; error: "round_closed" }> {
  const denied = authorize(actor, "pickup.void");
  if (denied) return denied;
  const reason = input.reason?.trim();
  if (!reason) return { status: 400, error: "reason_required" };

  return db.$transaction(async (tx) => {
    // Scoped to the caller's organisation: another NGO's pickup is "not found".
    const pickup = await tx.pickup.findFirst({
      where: { id: input.pickupId, voidedAt: null, round: { organisationId: actor.organisationId } },
      select: { roundId: true },
    });
    if (!pickup) return { status: 404 as const, error: "pickup_not_found_or_already_voided" };
    const [round] = await tx.$queryRaw<{ status: string }[]>`
      SELECT "status" FROM "Round" WHERE "id" = ${pickup.roundId} FOR SHARE`;
    if (round?.status !== "OPEN") return { status: 409 as const, error: "round_closed" as const };
    const res = await tx.pickup.updateMany({
      where: { id: input.pickupId, voidedAt: null },
      data: { voidedAt: new Date(), voidedById: actor.userId, voidReason: reason },
    });
    if (res.count === 0) return { status: 404 as const, error: "pickup_not_found_or_already_voided" };
    await writeAudit(tx, actor, {
      action: "PICKUP_VOIDED",
      entity: "Pickup",
      entityId: input.pickupId,
      after: { reason },
    });
    return { status: 200 as const };
  });
}
