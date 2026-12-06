import type { PrismaClient } from "@/generated/prisma/client";
import { normalizeName } from "@/lib/normalize";

// Duplicate scoring and candidate creation (AH-12).
//
// Signals, from the ticket and from the five duplicate types in MH-08:
//   phone    exact normalised phone match                  strong
//   name     pg_trgm similarity of the normalised names     medium, same area only
//   members  share of member names in common (head too)    supporting
//   size     same number of members                        supporting
// Trigram similarity ignores word order, so "Kamal Dib" and "Dib Kamal" match.
// An Arabic and a Latin spelling of one name share no trigrams; those pairs
// are caught by the phone, which is what H9 found families keep.

export const WEIGHTS = { phone: 0.6, name: 0.3, area: 0.1, members: 0.5, size: 0.05 } as const;
const MAX_SCORE = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);
// Scores are scaled to 0..1 (1 = every signal matches). A shared phone alone
// (0.39), or the same name in the same area with the same household size
// (0.29), is enough to send a pair for review.
// Tuned with the S1 run (MH-12, docs/s1-threshold.md): on the seed the weakest
// real duplicates score 0.29 and the highest non-duplicate 0.19, so 0.24 sits
// in the middle of that gap instead of on the edge of it.
export const THRESHOLD = 0.24;
export const MIN_NAME_SIMILARITY = 0.5;

export type Reason =
  | { code: "phone"; label: string }
  | { code: "name"; label: string; similarity: number }
  | { code: "area"; label: string }
  | { code: "members"; label: string; shared: number; total: number }
  | { code: "size"; label: string };

export type PairSide = {
  phoneNormalized: string | null;
  area: string;
  memberNames: string[]; // as typed; normalised here
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Score for one pair. nameSimilarity comes from pg_trgm (0..1). */
export function scorePair(a: PairSide, b: PairSide, nameSimilarity: number): { score: number; reasons: Reason[] } {
  const reasons: Reason[] = [];
  let score = 0;

  if (a.phoneNormalized && a.phoneNormalized === b.phoneNormalized) {
    score += WEIGHTS.phone;
    reasons.push({ code: "phone", label: "Same phone" });
  }

  const sameArea = a.area.trim().toLowerCase() === b.area.trim().toLowerCase();
  if (sameArea && nameSimilarity >= MIN_NAME_SIMILARITY) {
    score += WEIGHTS.name * nameSimilarity;
    reasons.push({ code: "name", label: nameSimilarity >= 0.999 ? "Same name" : "Similar name", similarity: round2(nameSimilarity) });
  }
  if (sameArea) {
    score += WEIGHTS.area;
    reasons.push({ code: "area", label: "Same area" });
  }

  const namesA = new Set(a.memberNames.map(normalizeName).filter(Boolean));
  const namesB = new Set(b.memberNames.map(normalizeName).filter(Boolean));
  // Two or more people in common, out of the larger household.
  const shared = [...namesA].filter((n) => namesB.has(n)).length;
  const total = Math.max(namesA.size, namesB.size);
  if (shared >= 2) {
    score += WEIGHTS.members * (shared / total);
    reasons.push({ code: "members", label: `${shared} of ${total} members`, shared, total });
  }

  if (a.memberNames.length === b.memberNames.length) {
    score += WEIGHTS.size;
    reasons.push({ code: "size", label: "Same household size" });
  }

  return { score: round2(score / MAX_SCORE), reasons };
}

type Row = { id: string; phoneNormalized: string | null; area: string; createdAt: Date; nameSimilarity: number };

export type NewCandidate = { candidateId: string; otherHouseholdId: string; score: number; reasons: Reason[] };

/**
 * Finds likely duplicates of one household and stores those above the
 * threshold as OPEN DuplicateCandidates. A pair that already has a candidate,
 * whatever its status, is skipped, so a dismissed pair is never flagged again.
 * Only active households of the same organisation are compared.
 */
export async function detectDuplicates(db: PrismaClient, householdId: string): Promise<NewCandidate[]> {
  const h = await db.household.findUnique({
    where: { id: householdId },
    select: { id: true, organisationId: true, status: true, headNameNormalized: true, phoneNormalized: true, area: true, createdAt: true, members: { select: { name: true } } },
  });
  if (!h || h.status !== "ACTIVE") return [];

  // Phone matches anywhere in the organisation. In the same area: similar names
  // (trigram index; "%" is pg_trgm's similarity operator, default 0.3), and
  // households of the same size, whose member lists are compared below; that
  // finds a family registered again with the spouse as head.
  const rows = await db.$queryRaw<Row[]>`
    SELECT "id", "phoneNormalized", "area", "createdAt",
           similarity("headNameNormalized", ${h.headNameNormalized})::float AS "nameSimilarity"
    FROM "Household"
    WHERE "organisationId" = ${h.organisationId}
      AND "status" = 'ACTIVE'
      AND "id" <> ${h.id}
      AND (
        ("phoneNormalized" IS NOT NULL AND "phoneNormalized" = ${h.phoneNormalized})
        OR (lower("area") = lower(${h.area}) AND "headNameNormalized" % ${h.headNameNormalized})
        OR (lower("area") = lower(${h.area})
            AND (SELECT count(*) FROM "Member" m WHERE m."householdId" = "Household"."id") = ${h.members.length})
      )`;
  if (rows.length === 0) return [];

  const otherIds = rows.map((r) => r.id);
  const [members, existing] = await Promise.all([
    db.member.findMany({ where: { householdId: { in: otherIds } }, select: { householdId: true, name: true } }),
    db.duplicateCandidate.findMany({
      where: {
        OR: [
          { householdAId: h.id, householdBId: { in: otherIds } },
          { householdBId: h.id, householdAId: { in: otherIds } },
        ],
      },
      select: { householdAId: true, householdBId: true },
    }),
  ]);
  const seen = new Set(existing.flatMap((c) => [c.householdAId, c.householdBId]));
  const namesOf = new Map<string, string[]>();
  for (const m of members) namesOf.set(m.householdId, [...(namesOf.get(m.householdId) ?? []), m.name]);

  const self: PairSide = { phoneNormalized: h.phoneNormalized, area: h.area, memberNames: h.members.map((m) => m.name) };
  const created: NewCandidate[] = [];
  for (const r of rows) {
    if (seen.has(r.id)) continue;
    const { score, reasons } = scorePair(self, { phoneNormalized: r.phoneNormalized, area: r.area, memberNames: namesOf.get(r.id) ?? [] }, r.nameSimilarity);
    if (score < THRESHOLD) continue;
    // A is the household registered first, B the later one.
    const [a, b] = r.createdAt <= h.createdAt ? [r.id, h.id] : [h.id, r.id];
    const c = await db.duplicateCandidate.upsert({
      where: { householdAId_householdBId: { householdAId: a, householdBId: b } },
      create: { householdAId: a, householdBId: b, score, reasons },
      update: {},
      select: { id: true },
    });
    created.push({ candidateId: c.id, otherHouseholdId: r.id, score, reasons });
  }
  return created;
}

/** Runs detection over every active household of an organisation (after a seed or import). */
export async function scanOrganisation(db: PrismaClient, organisationId: string): Promise<{ households: number; candidates: number }> {
  const households = await db.household.findMany({
    where: { organisationId, status: "ACTIVE" },
    select: { id: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  let candidates = 0;
  for (const h of households) candidates += (await detectDuplicates(db, h.id)).length;
  return { households: households.length, candidates };
}
