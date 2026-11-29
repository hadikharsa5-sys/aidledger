import type { PrismaClient } from "@/generated/prisma/client";
import { checkEligibility, readRoundEligibility, type Eligibility, type IneligibleReason } from "@/lib/eligibility";
import { normalizeName, toLatinDigits } from "@/lib/normalize";
import { authorize } from "@/lib/permissions";
import type { Actor, Proxy } from "@/lib/pickups";

// What the volunteer sees after a scan or a search (MR-13, MR-14).
// This only READS. Recording still goes through recordPickup, which is the one
// place that decides (with the unique index) whether a pickup is accepted.
// So if two volunteers both see "Eligible" for the same family, only the first
// Confirm wins and the second one gets "Already collected".

export type HouseholdSummary = {
  id: string;
  code: string;
  headName: string;
  area: string;
  size: number;
  phoneMasked: string | null;
};

export type LookupResult =
  | { state: "eligible"; household: HouseholdSummary }
  | {
      state: "collected";
      household: HouseholdSummary;
      existing: { pickupId: string; at: Date; volunteer: string; point: string | null; proxy: Proxy | null };
    }
  | { state: "not_eligible"; household: HouseholdSummary; reason: IneligibleReason }
  | { state: "merged"; household: HouseholdSummary }
  | { state: "inactive"; household: HouseholdSummary }
  | { state: "not_found" }
  | { state: "round_not_open" }
  | { state: "invalid_eligibility" }
  | { state: "round_not_found" }
  | { state: "forbidden" };

type Round = { id: string; status: string; eligibility: Eligibility };

const householdInclude = (roundId: string) =>
  ({
    _count: { select: { members: true } },
    pickups: {
      where: { roundId, voidedAt: null },
      include: { volunteer: { select: { name: true } } },
      take: 1,
    },
  }) as const;

type HouseholdRow = {
  id: string;
  code: string;
  headName: string;
  area: string;
  phoneNormalized: string | null;
  status: "ACTIVE" | "MERGED" | "INACTIVE";
  vulnerabilityFlags: Parameters<typeof checkEligibility>[1]["flags"];
  _count: { members: number };
  pickups: {
    id: string;
    recordedAt: Date;
    point: string | null;
    proxyName: string | null;
    proxyRelation: string | null;
    proxyIdOrNote: string | null;
    volunteer: { name: string };
  }[];
};

/** "+96170123412" -> "70 •• •• 12". Phones are only partly shown on screen. */
export function maskPhone(phoneNormalized: string | null): string | null {
  if (!phoneNormalized) return null;
  const national = phoneNormalized.replace(/^\+961/, "");
  if (national.length < 5) return "••";
  return `${national.slice(0, 2)} •• •• ${national.slice(-2)}`;
}

function summarise(h: HouseholdRow): HouseholdSummary {
  return {
    id: h.id,
    code: h.code,
    headName: h.headName,
    area: h.area,
    size: h._count.members,
    phoneMasked: maskPhone(h.phoneNormalized),
  };
}

/** Same order of checks as recordPickup, so the screen and the server agree. */
function classify(round: Round, h: HouseholdRow): LookupResult {
  const household = summarise(h);
  if (h.status === "MERGED") return { state: "merged", household };
  if (h.status === "INACTIVE") return { state: "inactive", household };
  const reason = checkEligibility(round.eligibility, {
    area: h.area,
    flags: h.vulnerabilityFlags,
    size: h._count.members,
  });
  if (reason) return { state: "not_eligible", household, reason };
  const p = h.pickups[0];
  if (p) {
    return {
      state: "collected",
      household,
      existing: {
        pickupId: p.id,
        at: p.recordedAt,
        volunteer: p.volunteer.name,
        point: p.point,
        proxy: p.proxyName ? { name: p.proxyName, relation: p.proxyRelation ?? "", idOrNote: p.proxyIdOrNote ?? "" } : null,
      },
    };
  }
  return { state: "eligible", household };
}

type OpenRound =
  | { ok: true; round: Round }
  | { ok: false; error: "forbidden" | "round_not_found" | "round_not_open" | "invalid_eligibility" };

async function openRound(db: PrismaClient, actor: Actor, roundId: string): Promise<OpenRound> {
  if (authorize(actor, "pickup.record")) return { ok: false, error: "forbidden" };
  const round = await db.round.findFirst({
    where: { id: roundId, organisationId: actor.organisationId },
    select: { id: true, status: true, eligibility: true },
  });
  if (!round) return { ok: false, error: "round_not_found" };
  if (round.status !== "OPEN") return { ok: false, error: "round_not_open" };
  // Rules that can't be read must not show everyone as eligible (same as recordPickup).
  const rules = readRoundEligibility(round.eligibility);
  if (!rules.ok) return { ok: false, error: "invalid_eligibility" };
  return { ok: true, round: { ...round, eligibility: rules.rules } };
}

/** Card codes are printed in capitals; people type them any way (matched case-insensitively too). */
export function normaliseCode(code: string): string {
  return toLatinDigits(code).trim().toUpperCase().replace(/\s+/g, "");
}

/** MR-13: what a scanned (or typed) card code means for this round. */
export async function lookupByCode(db: PrismaClient, actor: Actor, roundId: string, code: string): Promise<LookupResult> {
  const r = await openRound(db, actor, roundId);
  if (!r.ok) return { state: r.error };
  const clean = normaliseCode(code);
  if (!clean) return { state: "not_found" };
  const h = await db.household.findFirst({
    where: { code: { equals: clean, mode: "insensitive" }, organisationId: actor.organisationId },
    include: householdInclude(roundId),
  });
  return h ? classify(r.round, h) : { state: "not_found" };
}

export type SearchResult =
  | { status: 200; results: Extract<LookupResult, { household: HouseholdSummary }>[] }
  | { status: 400; error: "query_too_short" }
  | { status: 403 | 404 | 422; error: "forbidden" | "round_not_found" | "round_not_open" | "invalid_eligibility" };

const SEARCH_LIMIT = 20;

/**
 * MR-13 search fallback for lost or damaged cards: by name (Arabic or Latin,
 * fuzzy, through the trigram index), by phone (any 4+ digits of it) or by card
 * code. Only active households of the caller's organisation are returned, each
 * already classified for this round so the list shows its status.
 */
export async function searchHouseholds(db: PrismaClient, actor: Actor, roundId: string, query: string): Promise<SearchResult> {
  const r = await openRound(db, actor, roundId);
  if (!r.ok) {
    const map = { forbidden: 403, round_not_found: 404, round_not_open: 422, invalid_eligibility: 422 } as const;
    return { status: map[r.error], error: r.error };
  }
  const q = query.trim();
  if (q.length < 2) return { status: 400, error: "query_too_short" };

  const ids = new Set<string>();
  const orgId = actor.organisationId;

  // Card code, typed by hand.
  const code = normaliseCode(q);
  if (/^[A-Z0-9-]{4,}$/.test(code) && /\d/.test(code)) {
    const byCode = await db.household.findMany({
      where: { organisationId: orgId, status: "ACTIVE", code: { startsWith: code, mode: "insensitive" } },
      select: { id: true },
      take: SEARCH_LIMIT,
    });
    byCode.forEach((h) => ids.add(h.id));
  }

  // Phone: any run of 4+ digits, with or without the leading 0 / +961.
  let digits = toLatinDigits(q).replace(/\D/g, "");
  if (digits.startsWith("00961")) digits = digits.slice(5);
  else if (digits.startsWith("961") && digits.length > 8) digits = digits.slice(3);
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length >= 4) {
    const byPhone = await db.household.findMany({
      where: { organisationId: orgId, status: "ACTIVE", phoneNormalized: { contains: digits } },
      select: { id: true },
      take: SEARCH_LIMIT,
    });
    byPhone.forEach((h) => ids.add(h.id));
  }

  // Name: fuzzy match on the normalised name. word_similarity lets a single
  // typed word ("khalil") match inside a full name ("mohammad khalil"), and
  // `<%` can use the GIN trigram index.
  const name = normalizeName(q);
  if (name.replace(/\s/g, "").length >= 2) {
    const byName = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Household"
      WHERE "organisationId" = ${orgId}
        AND status = 'ACTIVE'
        AND (${name} <% "headNameNormalized" OR "headNameNormalized" LIKE ${"%" + name + "%"})
      ORDER BY word_similarity(${name}, "headNameNormalized") DESC, "headName"
      LIMIT ${SEARCH_LIMIT}`;
    byName.forEach((h) => ids.add(h.id));
  }

  if (ids.size === 0) return { status: 200, results: [] };
  const order = [...ids].slice(0, SEARCH_LIMIT);
  const rows = await db.household.findMany({
    where: { id: { in: order }, organisationId: orgId },
    include: householdInclude(roundId),
  });
  const byId = new Map(rows.map((h) => [h.id, h]));
  const results = order
    .map((id) => byId.get(id))
    .filter((h): h is NonNullable<typeof h> => !!h)
    .map((h) => classify(r.round, h) as Extract<LookupResult, { household: HouseholdSummary }>);
  return { status: 200, results };
}
