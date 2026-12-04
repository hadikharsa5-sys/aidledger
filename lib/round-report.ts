import type { PrismaClient, RoundStatus, VulnerabilityFlag } from "@/generated/prisma/client";
import { listEligibleHouseholds, readRoundEligibility, VULNERABILITY_FLAGS } from "@/lib/eligibility";
import { authorize } from "@/lib/permissions";
import type { Actor } from "@/lib/pickups";

// F5 round report (MH-13): for one round, households expected vs reached and
// items given out, broken down by area and by vulnerability, plus the
// proof-of-receipt log. The report page and Excel export (MH-14) and the PDF
// (MR-20) are built on this.
//
// - Expected: the households the round's eligibility rules select today,
//   the same list as the expected list (MR-11).
// - Reached: households with a pickup in this round that isn't voided. Voided
//   pickups (MR-16) never count. Pickups synced from offline phones (MR-19)
//   are ordinary pickups and count like any other; their recordedAt is when
//   the family actually collected.
// - Items: summed from each pickup's itemsGiven snapshot, so changing the
//   round's items later doesn't rewrite what was handed out.
// - Vulnerability: a household with two flags counts under both, so those rows
//   don't add up to the total. Households without a flag are under "NONE".
// - Receipts: one line per pickup, with the household code but no names or
//   phones (the export must not carry them, MH-14). A proxy shows only their
//   relation to the family.

export type ReportFlag = VulnerabilityFlag | "NONE";

export type ReceiptLine = {
  householdCode: string;
  recordedAt: Date;
  volunteer: string;
  collector: { type: "self" } | { type: "proxy"; relation: string };
  point: string | null;
};

export type RoundReport = {
  round: { id: string; name: string; date: Date; location: string; status: RoundStatus };
  totals: { expected: number; reached: number; reachedExpected: number };
  items: { name: string; quantity: number }[];
  byArea: { area: string; expected: number; reached: number }[];
  byVulnerability: { flag: ReportFlag; expected: number; reached: number }[];
  receipts: ReceiptLine[];
};

type Failure =
  | { status: 403; error: "forbidden" }
  | { status: 404; error: "round_not_found" }
  | { status: 422; error: "invalid_eligibility"; detail: string };

type ItemGiven = { name: string; quantity: number };

function readItemsGiven(value: unknown): ItemGiven[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (i): i is ItemGiven => typeof i?.name === "string" && typeof i?.quantity === "number" && Number.isFinite(i.quantity)
  );
}

const flagsOf = (flags: VulnerabilityFlag[]): ReportFlag[] => (flags.length ? flags : ["NONE"]);

/** Managers, coordinators and admins of the round's organisation. */
export async function getRoundReport(
  db: PrismaClient,
  actor: Actor,
  roundId: string
): Promise<{ status: 200; report: RoundReport } | Failure> {
  const denied = authorize(actor, "report.view");
  if (denied) return denied;

  const round = await db.round.findFirst({
    where: { id: roundId, organisationId: actor.organisationId },
    select: { id: true, name: true, date: true, location: true, status: true, eligibility: true },
  });
  if (!round) return { status: 404, error: "round_not_found" };
  const rules = readRoundEligibility(round.eligibility);
  if (!rules.ok) return { status: 422, error: "invalid_eligibility", detail: rules.error };

  const [expected, pickups] = await Promise.all([
    listEligibleHouseholds(db, actor.organisationId, rules.rules),
    db.pickup.findMany({
      where: { roundId, voidedAt: null },
      orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
      select: {
        recordedAt: true,
        itemsGiven: true,
        point: true,
        proxyName: true,
        proxyRelation: true,
        household: { select: { id: true, code: true, area: true, vulnerabilityFlags: true } },
        volunteer: { select: { name: true } },
      },
    }),
  ]);

  const expectedIds = new Set(expected.map((h) => h.id));
  const reached = new Map(pickups.map((p) => [p.household.id, p.household]));

  const items = new Map<string, number>();
  for (const p of pickups) {
    for (const i of readItemsGiven(p.itemsGiven)) items.set(i.name, (items.get(i.name) ?? 0) + i.quantity);
  }

  const areas = new Map<string, { expected: number; reached: number }>();
  const area = (name: string) => areas.get(name) ?? areas.set(name, { expected: 0, reached: 0 }).get(name)!;
  for (const h of expected) area(h.area).expected++;
  for (const h of reached.values()) area(h.area).reached++;

  const flags = new Map<ReportFlag, { expected: number; reached: number }>(
    [...VULNERABILITY_FLAGS, "NONE" as const].map((f) => [f, { expected: 0, reached: 0 }])
  );
  for (const h of expected) for (const f of flagsOf(h.flags)) flags.get(f)!.expected++;
  for (const h of reached.values()) for (const f of flagsOf(h.vulnerabilityFlags)) flags.get(f)!.reached++;

  return {
    status: 200,
    report: {
      round: { id: round.id, name: round.name, date: round.date, location: round.location, status: round.status },
      totals: {
        expected: expected.length,
        reached: reached.size,
        reachedExpected: [...reached.keys()].filter((id) => expectedIds.has(id)).length,
      },
      items: [...items].map(([name, quantity]) => ({ name, quantity })).sort((a, b) => a.name.localeCompare(b.name)),
      byArea: [...areas].map(([name, n]) => ({ area: name, ...n })).sort((a, b) => a.area.localeCompare(b.area)),
      byVulnerability: [...flags].map(([flag, n]) => ({ flag, ...n })),
      receipts: pickups.map((p) => ({
        householdCode: p.household.code,
        recordedAt: p.recordedAt,
        volunteer: p.volunteer.name,
        collector: p.proxyName ? { type: "proxy", relation: p.proxyRelation ?? "" } : { type: "self" },
        point: p.point,
      })),
    },
  };
}
