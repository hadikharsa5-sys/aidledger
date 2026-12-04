import type { PrismaClient } from "@/generated/prisma/client";
import { listEligibleHouseholds, readRoundEligibility } from "@/lib/eligibility";
import { normalizeName } from "@/lib/normalize";
import { authorize } from "@/lib/permissions";
import type { Actor } from "@/lib/pickups";
import { shownProxy, type ShownProxy } from "@/lib/visibility";

// HK-23: what a phone keeps so the pickup screen still works without signal.
// Only the open round's eligible households, and only what a volunteer may see
// (HK-16), whoever is logged in: phones are shared. No phone numbers, flags,
// notes or members, so offline search works by name and card code only.

export type OfflineHousehold = {
  id: string;
  code: string;
  headName: string;
  nameKey: string;
  area: string;
  size: number;
  collected: { at: string; volunteer: string; point: string | null; proxy: ShownProxy | null } | null;
};

export type OfflineRound = { roundId: string; savedAt: string; households: OfflineHousehold[] };

export type OfflineRoundResult =
  | { status: 200; round: OfflineRound }
  | { status: 403; error: "forbidden" }
  | { status: 404; error: "round_not_found" }
  | { status: 422; error: "round_not_open" | "invalid_eligibility" };

export async function getOfflineRound(db: PrismaClient, actor: Actor, roundId: string): Promise<OfflineRoundResult> {
  const denied = authorize(actor, "pickup.record");
  if (denied) return denied;
  const round = await db.round.findFirst({
    where: { id: roundId, organisationId: actor.organisationId },
    select: { id: true, status: true, eligibility: true },
  });
  if (!round) return { status: 404, error: "round_not_found" };
  if (round.status !== "OPEN") return { status: 422, error: "round_not_open" };
  const rules = readRoundEligibility(round.eligibility);
  if (!rules.ok) return { status: 422, error: "invalid_eligibility" };

  const [eligible, pickups] = await Promise.all([
    listEligibleHouseholds(db, actor.organisationId, rules.rules),
    db.pickup.findMany({
      where: { roundId, voidedAt: null },
      include: { volunteer: { select: { name: true } } },
    }),
  ]);
  const byHousehold = new Map(pickups.map((p) => [p.householdId, p]));

  return {
    status: 200,
    round: {
      roundId: round.id,
      savedAt: new Date().toISOString(),
      households: eligible.map((h) => {
        const p = byHousehold.get(h.id);
        return {
          id: h.id,
          code: h.code,
          headName: h.headName,
          nameKey: normalizeName(h.headName),
          area: h.area,
          size: h.size,
          collected: p
            ? { at: p.recordedAt.toISOString(), volunteer: p.volunteer.name, point: p.point, proxy: shownProxy("VOLUNTEER", p) }
            : null,
        };
      }),
    },
  };
}
