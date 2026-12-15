import type { PrismaClient } from "@/generated/prisma/client";
import { checkEligibility, readRoundEligibility, type Eligibility, type IneligibleReason } from "@/lib/eligibility";
import { normalizeName, toLatinDigits } from "@/lib/normalize";
import { authorize } from "@/lib/permissions";
import { resolveSurvivor } from "@/lib/survivor";
import type { Actor } from "@/lib/pickups";
import { shownProxy, type ShownProxy } from "@/lib/visibility";

// What the volunteer sees after a scan or a search (MR-13, MR-14).
// This only READS. Recording still goes through recordPickup, which is the one
// place that decides (with the unique index) whether a pickup is accepted.
// So if two volunteers both see "Eligible" for the same family, only the first
// Confirm wins and the second one gets "Already collected".

// What the scan screen shows about a family: name, area, card code, and the
// household size (needed for the "not enough people" reason). No phone, masked
// or not (HK-16): it never leaves the server, even though search can match on it.
export type HouseholdSummary = {
  id: string;
  code: string;
  headName: string;
  area: string;
  size: number;
};

export type LookupResult =
  | { state: "eligible"; household: HouseholdSummary }
  | {
      state: "collected";
      household: HouseholdSummary;
      existing: { pickupId: string; at: Date; volunteer: string; point: string | null; proxy: ShownProxy | null };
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
type Role = Actor["role"];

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

function summarise(h: HouseholdRow): HouseholdSummary {
  return {
    id: h.id,
    code: h.code,
    headName: h.headName,
    area: h.area,
    size: h._count.members,
  };
}

/** Same order of checks as recordPickup, so the screen and the server agree. */
function classify(role: Role, round: Round, h: HouseholdRow): LookupResult {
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
        proxy: shownProxy(role, p),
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
  // Card codes are short; anything else isn't one (KAN-61).
  if (typeof code !== "string" || code.length > 64) return { state: "not_found" };
  const clean = normaliseCode(code);
  if (!clean) return { state: "not_found" };
  const h = await db.household.findFirst({
    where: { code: { equals: clean, mode: "insensitive" }, organisationId: actor.organisationId },
    include: householdInclude(roundId),
  });
  if (!h) return { state: "not_found" };
  // AH-15: an old card of a merged household shows the household it was merged into.
  const survivor =
    h.status === "MERGED"
      ? await resolveSurvivor(
          (id) => db.household.findFirst({ where: { id, organisationId: actor.organisationId }, include: householdInclude(roundId) }),
          h
        )
      : null;
  return classify(actor.role, r.round, survivor ?? h);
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
  // Long enough for any name, phone or code; longer input is cut (KAN-61).
  const q = typeof query === "string" ? query.trim().slice(0, 100) : "";
  if (q.length < 2) return { status: 400, error: "query_too_short" };

  const ids = new Set<string>();
  const orgId = actor.organisationId;

  // Card code, typed by hand. Codes can be all letters ("AL-PFSFRJ"), so a
  // digit isn't required; a name-like query only costs one extra indexed lookup.
  const code = normaliseCode(q);
  if (/^[A-Z0-9-]{4,}$/.test(code)) {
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
    .map((h) => classify(actor.role, r.round, h) as Extract<LookupResult, { household: HouseholdSummary }>);
  return { status: 200, results };
}
