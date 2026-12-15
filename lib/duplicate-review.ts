import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import type { Reason } from "@/lib/duplicates";
import { normalizeName } from "@/lib/normalize";
import { authorize } from "@/lib/permissions";
import type { Actor } from "@/lib/pickups";

// Duplicate review queue (AH-14) and merge (AH-15).
// Only managers, admins and coordinators can see or act on candidates
// ("duplicate.review"), and nothing is ever merged without their decision.
// Every decision is written to the audit log in the same transaction.

const MERGE_STATUSES = ["OPEN", "MERGED", "DISMISSED"] as const;
export type QueueTab = "open" | "merged" | "dismissed";

const inOrg = (organisationId: string) => ({ householdA: { organisationId }, householdB: { organisationId } });
const bothActive = (organisationId: string) => ({
  householdA: { organisationId, status: "ACTIVE" as const },
  householdB: { organisationId, status: "ACTIVE" as const },
});

/** How many pairs wait for review, for the navigation badge. Null for roles that can't review. */
export async function countOpenCandidates(db: PrismaClient, actor: Actor): Promise<number | null> {
  if (authorize(actor, "duplicate.review")) return null;
  return db.duplicateCandidate.count({ where: { status: "OPEN", ...bothActive(actor.organisationId) } });
}

/** The queue: highest score first. Open pairs whose households are no longer both active are hidden. */
export async function listCandidates(db: PrismaClient, actor: Actor, tab: QueueTab = "open") {
  const denied = authorize(actor, "duplicate.review");
  if (denied) return denied;

  const status = tab === "merged" ? "MERGED" : tab === "dismissed" ? "DISMISSED" : "OPEN";
  const where: Prisma.DuplicateCandidateWhereInput = {
    ...inOrg(actor.organisationId),
    status,
    ...(status === "OPEN" ? bothActive(actor.organisationId) : {}),
  };
  const [rows, counts] = await Promise.all([
    db.duplicateCandidate.findMany({
      where,
      orderBy: status === "OPEN" ? [{ score: "desc" }, { createdAt: "asc" }] : [{ reviewedAt: "desc" }],
      take: 200,
      include: {
        householdA: { select: { id: true, code: true, headName: true } },
        householdB: { select: { id: true, code: true, headName: true } },
        reviewedBy: { select: { name: true } },
      },
    }),
    Promise.all(
      MERGE_STATUSES.map((s) =>
        db.duplicateCandidate.count({
          where: {
            ...inOrg(actor.organisationId),
            status: s,
            ...(s === "OPEN" ? bothActive(actor.organisationId) : {}),
          },
        })
      )
    ),
  ]);

  return {
    status: 200 as const,
    counts: { open: counts[0], merged: counts[1], dismissed: counts[2] },
    candidates: rows.map((c) => ({
      id: c.id,
      score: c.score,
      reasons: c.reasons as Reason[],
      a: c.householdA,
      b: c.householdB,
      reviewedBy: c.reviewedBy?.name ?? null,
      reviewedAt: c.reviewedAt,
    })),
  };
}

const householdDetail = {
  members: { select: { name: true, relation: true } },
  registeredBy: { select: { name: true } },
  pickups: {
    where: { voidedAt: null },
    orderBy: { recordedAt: "desc" as const },
    select: { recordedAt: true, round: { select: { id: true, name: true, status: true } } },
  },
} as const;

/** One pair side by side, with everything a coordinator needs to decide. */
export async function getCandidate(db: PrismaClient, actor: Actor, candidateId: string) {
  const denied = authorize(actor, "duplicate.review");
  if (denied) return denied;

  const c = await db.duplicateCandidate.findFirst({
    where: { id: candidateId, ...inOrg(actor.organisationId) },
    include: {
      householdA: { include: householdDetail },
      householdB: { include: householdDetail },
      reviewedBy: { select: { name: true } },
    },
  });
  if (!c) return { status: 404 as const, error: "not_found" as const };

  const side = (h: typeof c.householdA) => ({
    id: h.id,
    code: h.code,
    status: h.status,
    headName: h.headName,
    headNameNormalized: h.headNameNormalized,
    phone: h.phone,
    phoneNormalized: h.phoneNormalized,
    area: h.area,
    address: h.address,
    flags: h.vulnerabilityFlags,
    members: h.members,
    registeredBy: h.registeredBy.name,
    createdAt: h.createdAt,
    pickups: h.pickups.map((p) => ({ at: p.recordedAt, roundId: p.round.id, round: p.round.name, roundStatus: p.round.status })),
  });
  const a = side(c.householdA);
  const b = side(c.householdB);
  const memberSet = (s: typeof a) => new Set(s.members.map((m) => normalizeName(m.name)));
  const ma = memberSet(a);

  return {
    status: 200 as const,
    candidate: {
      id: c.id,
      status: c.status,
      score: c.score,
      reasons: c.reasons as Reason[],
      createdAt: c.createdAt,
      reviewedBy: c.reviewedBy?.name ?? null,
      reviewedAt: c.reviewedAt,
      a,
      b,
      same: {
        name: a.headNameNormalized === b.headNameNormalized,
        phone: !!a.phoneNormalized && a.phoneNormalized === b.phoneNormalized,
        area: a.area.trim().toLowerCase() === b.area.trim().toLowerCase(),
        members: [...memberSet(b)].filter((n) => ma.has(n)).length,
      },
    },
  };
}

type Decided = { status: 200 } | { status: 403; error: "forbidden" } | { status: 404; error: "not_found" } | { status: 409; error: "already_reviewed" };

/** "Not a duplicate". The pair stays stored as DISMISSED, so detection never flags it again. */
export async function dismissCandidate(db: PrismaClient, actor: Actor, candidateId: string): Promise<Decided> {
  const denied = authorize(actor, "duplicate.review");
  if (denied) return denied;

  return db.$transaction(async (tx) => {
    const c = await tx.duplicateCandidate.findFirst({ where: { id: candidateId, ...inOrg(actor.organisationId) } });
    if (!c) return { status: 404 as const, error: "not_found" as const };
    const res = await tx.duplicateCandidate.updateMany({
      where: { id: c.id, status: "OPEN" },
      data: { status: "DISMISSED", reviewedById: actor.userId, reviewedAt: new Date() },
    });
    if (res.count === 0) return { status: 409 as const, error: "already_reviewed" as const };
    await writeAudit(tx, actor, {
      action: "DUPLICATE_DISMISSED",
      entity: "DuplicateCandidate",
      entityId: c.id,
      before: { status: "OPEN" },
      after: { status: "DISMISSED", householdAId: c.householdAId, householdBId: c.householdBId },
    });
    return { status: 200 as const };
  });
}

export type BothCollected = { roundId: string; round: string; survivorAt: Date; mergedAt: Date };

export type MergeResult =
  | { status: 200; survivorId: string; survivorCode: string; mergedId: string; mergedCode: string; moved: { members: number; consents: number; pickups: number } }
  | { status: 400; error: "survivor_not_in_pair" }
  | { status: 403; error: "forbidden" }
  | { status: 404; error: "not_found" }
  | { status: 409; error: "already_reviewed" | "household_not_active" }
  | { status: 409; error: "both_collected"; rounds: BothCollected[] };

/**
 * AH-15: merge the pair into the household the reviewer chose to keep.
 *
 * In one transaction: the other household's consents and pickups move to the
 * survivor, members it doesn't already have move too, and it becomes MERGED
 * with mergedIntoId pointing at the survivor, so its old card leads there.
 * Both household rows are locked first, so a pickup recorded at the same
 * moment waits and then sees the merged state.
 *
 * If both households collected in the same round, the merge is refused: that
 * family may have received aid twice, and a coordinator must void one pickup
 * first.
 */
export async function mergeCandidate(db: PrismaClient, actor: Actor, candidateId: string, survivorId: string): Promise<MergeResult> {
  const denied = authorize(actor, "duplicate.review");
  if (denied) return denied;

  return db.$transaction(async (tx) => {
    const c = await tx.duplicateCandidate.findFirst({ where: { id: candidateId, ...inOrg(actor.organisationId) } });
    if (!c) return { status: 404 as const, error: "not_found" as const };
    if (survivorId !== c.householdAId && survivorId !== c.householdBId) return { status: 400 as const, error: "survivor_not_in_pair" as const };
    const mergedId = survivorId === c.householdAId ? c.householdBId : c.householdAId;

    // Lock both rows in a fixed order so two merges can't deadlock.
    const locked = await tx.$queryRaw<{ id: string; status: string; code: string }[]>`
      SELECT "id", "status", "code" FROM "Household"
      WHERE "id" IN (${survivorId}, ${mergedId})
      ORDER BY "id"
      FOR UPDATE`;
    const current = await tx.duplicateCandidate.findUnique({ where: { id: c.id }, select: { status: true } });
    if (current?.status !== "OPEN") return { status: 409 as const, error: "already_reviewed" as const };
    if (locked.length !== 2 || locked.some((h) => h.status !== "ACTIVE")) return { status: 409 as const, error: "household_not_active" as const };
    const codeOf = (id: string) => locked.find((h) => h.id === id)!.code;

    // Same round collected by both records: block, the coordinator decides.
    const clashes = await tx.$queryRaw<{ roundId: string; round: string; survivorAt: Date; mergedAt: Date }[]>`
      SELECT s."roundId", r."name" AS "round", s."recordedAt" AS "survivorAt", m."recordedAt" AS "mergedAt"
      FROM "Pickup" s
      JOIN "Pickup" m ON m."roundId" = s."roundId" AND m."householdId" = ${mergedId} AND m."voidedAt" IS NULL
      JOIN "Round" r ON r."id" = s."roundId"
      WHERE s."householdId" = ${survivorId} AND s."voidedAt" IS NULL
      ORDER BY s."recordedAt" DESC`;
    if (clashes.length > 0) return { status: 409 as const, error: "both_collected" as const, rounds: clashes };

    const [survivorMembers, mergedMembers] = await Promise.all([
      tx.member.findMany({ where: { householdId: survivorId }, select: { name: true } }),
      tx.member.findMany({ where: { householdId: mergedId }, select: { id: true, name: true, relation: true } }),
    ]);
    const known = new Set(survivorMembers.map((m) => normalizeName(m.name)));
    const newMembers = mergedMembers.filter((m) => !known.has(normalizeName(m.name)));
    for (const m of newMembers) {
      // The survivor keeps its own head of household.
      await tx.member.update({ where: { id: m.id }, data: { householdId: survivorId, relation: m.relation === "head" ? "other" : m.relation } });
    }
    const consents = await tx.consent.updateMany({ where: { householdId: mergedId }, data: { householdId: survivorId } });
    const pickups = await tx.pickup.updateMany({ where: { householdId: mergedId }, data: { householdId: survivorId } });

    await tx.household.update({ where: { id: mergedId }, data: { status: "MERGED", mergedIntoId: survivorId } });
    // Households merged into this one earlier now point straight at the survivor.
    await tx.household.updateMany({ where: { mergedIntoId: mergedId }, data: { mergedIntoId: survivorId } });
    await tx.duplicateCandidate.update({
      where: { id: c.id },
      data: { status: "MERGED", reviewedById: actor.userId, reviewedAt: new Date() },
    });

    const moved = { members: newMembers.length, consents: consents.count, pickups: pickups.count };
    await writeAudit(tx, actor, {
      action: "DUPLICATE_MERGED",
      entity: "DuplicateCandidate",
      entityId: c.id,
      before: { status: "OPEN", survivorId, mergedId },
      after: { status: "MERGED", survivorId, mergedId, survivorCode: codeOf(survivorId), mergedCode: codeOf(mergedId), moved },
    });

    return { status: 200 as const, survivorId, survivorCode: codeOf(survivorId), mergedId, mergedCode: codeOf(mergedId), moved };
  });
}
