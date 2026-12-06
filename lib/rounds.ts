import type { Prisma, PrismaClient, RoundStatus } from "@/generated/prisma/client";
import { writeAudit, type AuditAction } from "@/lib/audit";
import { authorize } from "@/lib/permissions";
import { listEligibleHouseholds, parseEligibility, readRoundEligibility, type Eligibility, type ExpectedHousehold } from "@/lib/eligibility";
import type { Actor } from "@/lib/pickups";

// Distribution rounds (MR-10) and their expected list (MR-11).
// Like lib/pickups.ts these take the acting user explicitly; the server actions
// that call them get the actor from the session (HK-12). Role checks use the
// shared permission table (HK-13) and audit rows go through writeAudit (HK-15).


// The only allowed moves. No going back: a closed round stays closed, and an
// open round can't return to draft once pickups may have been recorded.
const TRANSITIONS: Record<RoundStatus, RoundStatus[]> = {
  DRAFT: ["OPEN"],
  OPEN: ["CLOSED"],
  CLOSED: [],
};

export type RoundItemInput = { name: string; quantityPerHousehold: number };

export type RoundInput = {
  name: string;
  date: Date | string;
  location: string;
  items?: RoundItemInput[];
  eligibility?: unknown; // validated by parseEligibility
};

type Failure =
  | { status: 400; error: string }
  | { status: 403; error: "forbidden" }
  | { status: 404; error: "round_not_found" }
  | { status: 409; error: "round_closed" | "round_open" | "invalid_transition" | "status_changed"; detail?: string }
  | { status: 422; error: "no_items" }
  | { status: 422; error: "invalid_eligibility"; detail: string };

type Valid = {
  name?: string;
  date?: Date;
  location?: string;
  items?: RoundItemInput[];
  eligibility?: Eligibility;
};

/** Checks a full or partial round form. Only fields present in `input` are checked. */
function validate(input: Partial<RoundInput>, partial: boolean): { ok: true; value: Valid } | { ok: false; error: string } {
  const value: Valid = {};

  if (input.name !== undefined || !partial) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name || name.length > 120) return { ok: false, error: "name is required (up to 120 characters)" };
    value.name = name;
  }
  if (input.location !== undefined || !partial) {
    const location = typeof input.location === "string" ? input.location.trim() : "";
    if (!location || location.length > 200) return { ok: false, error: "location is required (up to 200 characters)" };
    value.location = location;
  }
  if (input.date !== undefined || !partial) {
    const date = input.date instanceof Date ? input.date : new Date(String(input.date ?? ""));
    if (Number.isNaN(date.getTime())) return { ok: false, error: "date is not a valid date" };
    value.date = date;
  }
  if (input.items !== undefined) {
    if (!Array.isArray(input.items) || input.items.length > 20) return { ok: false, error: "items must be a list of up to 20 items" };
    const items: RoundItemInput[] = [];
    for (const it of input.items) {
      const name = typeof it?.name === "string" ? it.name.trim() : "";
      const qty = it?.quantityPerHousehold;
      if (!name || name.length > 80) return { ok: false, error: "every item needs a name (up to 80 characters)" };
      if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1 || qty > 100) {
        return { ok: false, error: `quantity for "${name}" must be a whole number from 1 to 100` };
      }
      items.push({ name, quantityPerHousehold: qty });
    }
    value.items = items;
  }
  if (input.eligibility !== undefined) {
    const parsed = parseEligibility(input.eligibility);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const areas = parsed.rules.areas ?? [];
    if (areas.length > 50 || areas.some((a) => a.length > 80)) {
      return { ok: false, error: "choose up to 50 areas (each up to 80 characters)" };
    }
    value.eligibility = parsed.rules;
  }
  return { ok: true, value };
}

function audit(
  tx: Prisma.TransactionClient,
  actor: Actor,
  action: AuditAction,
  roundId: string,
  before: Prisma.InputJsonValue | undefined,
  after: Prisma.InputJsonValue
) {
  return writeAudit(tx, actor, { action, entity: "Round", entityId: roundId, before, after });
}

/** MR-10: create a round. It always starts as DRAFT. */
export async function createRound(
  db: PrismaClient,
  actor: Actor,
  input: RoundInput
): Promise<{ status: 201; roundId: string } | Failure> {
  const denied = authorize(actor, "round.manage");
  if (denied) return denied;
  const v = validate(input, false);
  if (!v.ok) return { status: 400, error: v.error };
  const { name, date, location, items = [], eligibility = {} } = v.value;

  const round = await db.$transaction(async (tx) => {
    const created = await tx.round.create({
      data: {
        organisationId: actor.organisationId,
        createdById: actor.userId,
        name: name!,
        date: date!,
        location: location!,
        eligibility,
        items: { create: items },
      },
    });
    await audit(tx, actor, "ROUND_CREATED", created.id, undefined, { name, date: date!.toISOString(), location, items, eligibility });
    return created;
  });
  return { status: 201, roundId: round.id };
}

/**
 * MR-10: edit a round.
 * - DRAFT: everything can change.
 * - OPEN: only name, date and location. Items and eligibility are locked so
 *   the expected list can't change in the middle of a distribution.
 * - CLOSED: nothing can change.
 */
export async function updateRound(
  db: PrismaClient,
  actor: Actor,
  roundId: string,
  input: Partial<RoundInput>
): Promise<{ status: 200 } | Failure> {
  const denied = authorize(actor, "round.manage");
  if (denied) return denied;
  const v = validate(input, true);
  if (!v.ok) return { status: 400, error: v.error };

  const round = await db.round.findFirst({
    where: { id: roundId, organisationId: actor.organisationId },
    include: { items: true },
  });
  if (!round) return { status: 404, error: "round_not_found" };
  if (round.status === "CLOSED") return { status: 409, error: "round_closed" };
  if (round.status === "OPEN" && (v.value.items !== undefined || v.value.eligibility !== undefined)) {
    return { status: 409, error: "round_open", detail: "items and eligibility can't change once a round is open" };
  }

  const { items, ...fields } = v.value;
  const updated = await db.$transaction(async (tx) => {
    // Lock the round's row and re-check its status: someone may have opened the
    // round between our read and this write. The explicit lock matters when only
    // the items change: updateMany with no fields doesn't touch the row, so it
    // wouldn't wait for an open that is running at the same moment.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Round"
      WHERE "id" = ${roundId} AND "organisationId" = ${actor.organisationId} AND "status" = ${round.status}::"RoundStatus"
      FOR UPDATE`;
    if (locked.length === 0) return false;
    if (Object.keys(fields).length) await tx.round.update({ where: { id: roundId }, data: fields });
    if (items) {
      await tx.roundItem.deleteMany({ where: { roundId } });
      await tx.roundItem.createMany({ data: items.map((i) => ({ ...i, roundId })) });
    }
    await audit(
      tx,
      actor,
      "ROUND_UPDATED",
      roundId,
      {
        name: round.name,
        date: round.date.toISOString(),
        location: round.location,
        eligibility: round.eligibility as Prisma.InputJsonValue,
        items: round.items.map((i) => ({ name: i.name, quantityPerHousehold: i.quantityPerHousehold })),
      },
      JSON.parse(JSON.stringify(v.value))
    );
    return true;
  });
  if (!updated) return { status: 409, error: "status_changed" };
  return { status: 200 };
}

/** Thrown inside the open transaction to roll it back when the round has no items. */
class NoItems extends Error {}

/**
 * MR-10: move a round to its next status (DRAFT → OPEN → CLOSED).
 * A round can only open if it has at least one item. The change is applied
 * only if the round is still in the status we read, so two coordinators
 * clicking at once can't both "win"; the loser gets 409 status_changed.
 *
 * The item check is inside the same transaction, after the status update.
 * That update locks the round's row, and updateRound locks the same row
 * before it replaces the items, so an open and an edit that removes every
 * item run one after the other. A check before the transaction could pass,
 * then the items be removed, and the round open empty.
 */
export async function changeRoundStatus(
  db: PrismaClient,
  actor: Actor,
  roundId: string,
  to: RoundStatus
): Promise<{ status: 200; from: RoundStatus; to: RoundStatus } | Failure> {
  const denied = authorize(actor, "round.manage");
  if (denied) return denied;

  const round = await db.round.findFirst({
    where: { id: roundId, organisationId: actor.organisationId },
    select: { status: true },
  });
  if (!round) return { status: 404, error: "round_not_found" };
  const from = round.status;
  if (!TRANSITIONS[from].includes(to)) {
    return { status: 409, error: "invalid_transition", detail: `${from} → ${to} is not allowed` };
  }

  try {
    const changed = await db.$transaction(async (tx) => {
      const res = await tx.round.updateMany({
        where: { id: roundId, organisationId: actor.organisationId, status: from },
        data: { status: to },
      });
      if (res.count === 0) return false;
      // Counted after the row lock above, so it sees any edit that finished first.
      if (to === "OPEN" && (await tx.roundItem.count({ where: { roundId } })) === 0) throw new NoItems();
      await audit(tx, actor, "ROUND_STATUS_CHANGED", roundId, { status: from }, { status: to });
      return true;
    });
    if (!changed) return { status: 409, error: "status_changed" };
  } catch (err) {
    if (err instanceof NoItems) return { status: 422, error: "no_items" }; // the throw rolled the status change back
    throw err;
  }
  return { status: 200, from, to };
}

/**
 * MR-11: the households expected at a round, and how many.
 * Coordinators, managers and admins only (it lists names).
 */
export async function getExpectedList(
  db: PrismaClient,
  actor: Actor,
  roundId: string
): Promise<{ status: 200; count: number; households: ExpectedHousehold[] } | Failure> {
  const denied = authorize(actor, "round.viewExpected");
  if (denied) return denied;
  const round = await db.round.findFirst({
    where: { id: roundId, organisationId: actor.organisationId },
    select: { eligibility: true },
  });
  if (!round) return { status: 404, error: "round_not_found" };
  const parsed = readRoundEligibility(round.eligibility);
  if (!parsed.ok) return { status: 422, error: "invalid_eligibility", detail: parsed.error };
  const households = await listEligibleHouseholds(db, actor.organisationId, parsed.rules);
  return { status: 200, count: households.length, households };
}

export type RoundSummary = {
  id: string;
  name: string;
  date: Date;
  location: string;
  status: RoundStatus;
  itemCount: number;
  pickupCount: number;
};

/** Every round of the caller's organisation, newest date first. Any signed-in role. */
export async function listRounds(db: PrismaClient, actor: Actor): Promise<RoundSummary[]> {
  const rounds = await db.round.findMany({
    where: { organisationId: actor.organisationId },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      name: true,
      date: true,
      location: true,
      status: true,
      _count: { select: { items: true, pickups: { where: { voidedAt: null } } } },
    },
  });
  return rounds.map(({ _count, ...r }) => ({ ...r, itemCount: _count.items, pickupCount: _count.pickups }));
}

/**
 * One round with its items and rules, or null when it isn't in the caller's organisation.
 * `eligibility` is null when the saved rules can't be read (`eligibilityError` says why);
 * pages must show that, not treat it as "everyone is eligible".
 */
export async function getRound(db: PrismaClient, actor: Actor, roundId: string) {
  const round = await db.round.findFirst({
    where: { id: roundId, organisationId: actor.organisationId },
    include: {
      items: { orderBy: { name: "asc" } },
      createdBy: { select: { name: true } },
      _count: { select: { pickups: { where: { voidedAt: null } } } },
    },
  });
  if (!round) return null;
  const parsed = readRoundEligibility(round.eligibility);
  return {
    ...round,
    eligibility: parsed.ok ? parsed.rules : null,
    eligibilityError: parsed.ok ? null : parsed.error,
    pickupCount: round._count.pickups,
  };
}

/** The areas the organisation's households live in, for the eligibility picker. */
export async function listAreas(db: PrismaClient, actor: Actor): Promise<string[]> {
  const rows = await db.household.findMany({
    where: { organisationId: actor.organisationId, status: "ACTIVE" },
    distinct: ["area"],
    select: { area: true },
    orderBy: { area: "asc" },
  });
  return rows.map((r) => r.area);
}
