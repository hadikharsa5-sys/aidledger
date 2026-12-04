// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { CURRENT_CONSENT_VERSION } from "@/lib/consent";
import { createPrismaClient } from "@/lib/db";
import { dismissCandidate, getCandidate, listCandidates, mergeCandidate } from "@/lib/duplicate-review";
import { registerHousehold, type RegistrationInput } from "@/lib/households";
import { lookupByCode } from "@/lib/pickup-lookup";
import { recordPickup, type Actor } from "@/lib/pickups";
import { makeOrganisation, makeRound, makeUser } from "./helpers/factory";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("duplicate review and merge (AH-14, AH-15)", () => {
  let db: PrismaClient;
  beforeAll(() => {
    db = createPrismaClient(TEST_DB);
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  // A fresh organisation with one flagged pair: A registered first, B second.
  async function setup() {
    const orgId = (await makeOrganisation(db)).id;
    const actorFor = async (role: Actor["role"]): Promise<Actor> => ({ userId: (await makeUser(db, orgId, role)).id, role, organisationId: orgId });
    const volunteer = await actorFor("VOLUNTEER");
    const coordinator = await actorFor("COORDINATOR");
    const register = async (o: Partial<RegistrationInput>) => {
      const r = await registerHousehold(db, volunteer, {
        headName: "Rami Hamoud",
        phone: "03 412 587",
        area: "Saida",
        head: { sex: "MALE", ageBand: "AGE_40_59" },
        members: [{ name: "Karim Hamoud", relation: "child", sex: "MALE", ageBand: "AGE_5_17" }],
        consent: { given: true, textVersion: CURRENT_CONSENT_VERSION },
        ...o,
      });
      if (r.status !== 201) throw new Error("not registered");
      return r;
    };
    const a = await register({});
    const b = await register({
      headName: "Ghada Hamoud",
      head: { sex: "FEMALE", ageBand: "AGE_18_39" },
      members: [
        { name: "Karim Hamoud", relation: "child", sex: "MALE", ageBand: "AGE_5_17" },
        { name: "Lina Hamoud", relation: "child", sex: "FEMALE", ageBand: "AGE_0_4" },
      ],
    });
    const candidate = await db.duplicateCandidate.findFirstOrThrow({ where: { householdAId: a.householdId, householdBId: b.householdId } });
    return { orgId, volunteer, coordinator, actorFor, register, a, b, candidate };
  }

  describe("queue (AH-14)", () => {
    it("is only for managers, admins and coordinators (server-checked)", async () => {
      const { volunteer, actorFor, candidate } = await setup();
      expect(await listCandidates(db, volunteer)).toEqual({ status: 403, error: "forbidden" });
      expect(await getCandidate(db, volunteer, candidate.id)).toEqual({ status: 403, error: "forbidden" });
      expect(await dismissCandidate(db, volunteer, candidate.id)).toEqual({ status: 403, error: "forbidden" });
      for (const role of ["ADMIN", "MANAGER", "COORDINATOR"] as const) {
        expect((await listCandidates(db, await actorFor(role))).status).toBe(200);
      }
    });

    it("lists open pairs, highest score first, with reasons", async () => {
      const { coordinator, register, candidate } = await setup();
      await register({ headName: "Omar Khoury", phone: "70 999 999", area: "Mina", members: [] });
      await register({ headName: "Omar Khoury", phone: "70 999 999", area: "Mina", members: [] });
      const r = await listCandidates(db, coordinator);
      if (r.status !== 200) throw new Error();
      expect(r.counts.open).toBe(2);
      expect(r.candidates.map((c) => c.score)).toEqual([...r.candidates.map((c) => c.score)].sort((x, y) => y - x));
      expect(r.candidates.find((c) => c.id === candidate.id)?.reasons.map((x) => x.label)).toContain("Same phone");
    });

    it("never shows another organisation's pairs", async () => {
      const one = await setup();
      const two = await setup();
      const r = await listCandidates(db, two.coordinator);
      if (r.status !== 200) throw new Error();
      expect(r.candidates.map((c) => c.id)).not.toContain(one.candidate.id);
      expect(await getCandidate(db, two.coordinator, one.candidate.id)).toEqual({ status: 404, error: "not_found" });
    });

    it("shows both households side by side with what matches", async () => {
      const { coordinator, candidate, a, b } = await setup();
      const r = await getCandidate(db, coordinator, candidate.id);
      if (r.status !== 200) throw new Error();
      expect(r.candidate.a.id).toBe(a.householdId);
      expect(r.candidate.b.id).toBe(b.householdId);
      expect(r.candidate.same).toMatchObject({ phone: true, area: true, name: false, members: 1 });
    });
  });

  describe("Not a duplicate", () => {
    it("dismisses the pair, records who and when, and logs it", async () => {
      const { coordinator, candidate } = await setup();
      expect(await dismissCandidate(db, coordinator, candidate.id)).toEqual({ status: 200 });
      const c = await db.duplicateCandidate.findUniqueOrThrow({ where: { id: candidate.id } });
      expect(c).toMatchObject({ status: "DISMISSED", reviewedById: coordinator.userId });
      expect(c.reviewedAt).toBeInstanceOf(Date);
      const audit = await db.auditLog.findMany({ where: { entity: "DuplicateCandidate", entityId: candidate.id } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ action: "DUPLICATE_DISMISSED", userId: coordinator.userId });
    });

    it("can't be decided twice", async () => {
      const { coordinator, candidate } = await setup();
      await dismissCandidate(db, coordinator, candidate.id);
      expect(await dismissCandidate(db, coordinator, candidate.id)).toEqual({ status: 409, error: "already_reviewed" });
      expect((await mergeCandidate(db, coordinator, candidate.id, candidate.householdAId)).status).toBe(409);
    });
  });

  describe("merge (AH-15)", () => {
    it("only managers, admins and coordinators can merge; nothing merges on its own", async () => {
      const { volunteer, candidate, b } = await setup();
      expect(await mergeCandidate(db, volunteer, candidate.id, candidate.householdAId)).toEqual({ status: 403, error: "forbidden" });
      expect((await db.household.findUniqueOrThrow({ where: { id: b.householdId } })).status).toBe("ACTIVE");
      expect((await db.duplicateCandidate.findUniqueOrThrow({ where: { id: candidate.id } })).status).toBe("OPEN");
    });

    it("refuses a survivor that isn't one of the pair", async () => {
      const { coordinator, candidate, register } = await setup();
      const other = await register({ headName: "Someone Else", phone: null, area: "Tyre", members: [] });
      expect(await mergeCandidate(db, coordinator, candidate.id, other.householdId)).toEqual({ status: 400, error: "survivor_not_in_pair" });
    });

    it("moves members, consent and pickups to the survivor and points the old record at it", async () => {
      const { orgId, coordinator, volunteer, candidate, a, b } = await setup();
      const round = await makeRound(db, { organisationId: orgId, createdById: coordinator.userId, status: "CLOSED" });
      await db.pickup.create({ data: { roundId: round.id, householdId: b.householdId, volunteerId: volunteer.userId, itemsGiven: [] } });

      const r = await mergeCandidate(db, coordinator, candidate.id, a.householdId);
      expect(r).toMatchObject({ status: 200, survivorId: a.householdId, mergedId: b.householdId, moved: { members: 2, consents: 1, pickups: 1 } });

      const survivor = await db.household.findUniqueOrThrow({ where: { id: a.householdId }, include: { members: true, consents: true, pickups: true } });
      expect(survivor.members.map((m) => m.name).sort()).toEqual(["Ghada Hamoud", "Karim Hamoud", "Lina Hamoud", "Rami Hamoud"]);
      expect(survivor.members.filter((m) => m.relation === "head").map((m) => m.name)).toEqual(["Rami Hamoud"]);
      expect(survivor.consents).toHaveLength(2);
      expect(survivor.pickups).toHaveLength(1);

      const merged = await db.household.findUniqueOrThrow({ where: { id: b.householdId }, include: { members: true } });
      expect(merged).toMatchObject({ status: "MERGED", mergedIntoId: a.householdId });
      expect(merged.members.map((m) => m.name)).toEqual(["Karim Hamoud"]);
    });

    it("logs the approver and marks the pair merged", async () => {
      const { coordinator, candidate } = await setup();
      await mergeCandidate(db, coordinator, candidate.id, candidate.householdBId);
      const c = await db.duplicateCandidate.findUniqueOrThrow({ where: { id: candidate.id } });
      expect(c).toMatchObject({ status: "MERGED", reviewedById: coordinator.userId });
      const [audit] = await db.auditLog.findMany({ where: { entity: "DuplicateCandidate", entityId: candidate.id } });
      expect(audit).toMatchObject({ action: "DUPLICATE_MERGED", userId: coordinator.userId });
      expect(audit.after).toMatchObject({ survivorId: candidate.householdBId, mergedId: candidate.householdAId });
    });

    it("is blocked with a clear message when both records collected in the open round", async () => {
      const { orgId, coordinator, volunteer, candidate, a, b } = await setup();
      const round = await makeRound(db, { organisationId: orgId, createdById: coordinator.userId });
      for (const h of [a, b]) expect((await recordPickup(db, volunteer, { roundId: round.id, householdCode: h.code })).status).toBe(201);

      const r = await mergeCandidate(db, coordinator, candidate.id, a.householdId);
      expect(r).toMatchObject({ status: 409, error: "both_collected", rounds: [{ roundId: round.id, round: "Winter kits, December" }] });
      expect((await db.household.findUniqueOrThrow({ where: { id: b.householdId } })).status).toBe("ACTIVE");
      expect((await db.duplicateCandidate.findUniqueOrThrow({ where: { id: candidate.id } })).status).toBe("OPEN");
      expect(await db.pickup.count({ where: { householdId: b.householdId } })).toBe(1);
    });

    it("works again once one of the two pickups is voided", async () => {
      const { orgId, coordinator, volunteer, candidate, a, b } = await setup();
      const round = await makeRound(db, { organisationId: orgId, createdById: coordinator.userId });
      await recordPickup(db, volunteer, { roundId: round.id, householdCode: a.code });
      await recordPickup(db, volunteer, { roundId: round.id, householdCode: b.code });
      await db.pickup.updateMany({ where: { householdId: b.householdId }, data: { voidedAt: new Date(), voidedById: coordinator.userId, voidReason: "duplicate" } });
      expect((await mergeCandidate(db, coordinator, candidate.id, a.householdId)).status).toBe(200);
    });
  });

  describe("the merged household's old card", () => {
    it("leads to the survivor, which can collect once", async () => {
      const { orgId, coordinator, volunteer, candidate, a, b } = await setup();
      const round = await makeRound(db, { organisationId: orgId, createdById: coordinator.userId });
      await mergeCandidate(db, coordinator, candidate.id, a.householdId);

      const looked = await lookupByCode(db, volunteer, round.id, b.code);
      expect(looked).toMatchObject({ state: "eligible", household: { id: a.householdId, code: a.code } });

      const first = await recordPickup(db, volunteer, { roundId: round.id, householdCode: b.code });
      expect(first).toMatchObject({ status: 201, householdId: a.householdId });
    });

    it("can't collect twice: old card after new card, or new card after old card", async () => {
      const { orgId, coordinator, volunteer, candidate, a, b } = await setup();
      const round = await makeRound(db, { organisationId: orgId, createdById: coordinator.userId });
      await mergeCandidate(db, coordinator, candidate.id, a.householdId);

      expect((await recordPickup(db, volunteer, { roundId: round.id, householdCode: a.code })).status).toBe(201);
      expect(await recordPickup(db, volunteer, { roundId: round.id, householdCode: b.code })).toMatchObject({ status: 409, error: "already_collected" });
      expect(await lookupByCode(db, volunteer, round.id, b.code)).toMatchObject({ state: "collected", household: { id: a.householdId } });
      expect(await db.pickup.count({ where: { roundId: round.id, voidedAt: null } })).toBe(1);
    });

    it("still says merged when the survivor is no longer active", async () => {
      const { orgId, coordinator, volunteer, candidate, a, b } = await setup();
      const round = await makeRound(db, { organisationId: orgId, createdById: coordinator.userId });
      await mergeCandidate(db, coordinator, candidate.id, a.householdId);
      await db.household.update({ where: { id: a.householdId }, data: { status: "INACTIVE" } });
      expect(await recordPickup(db, volunteer, { roundId: round.id, householdCode: b.code })).toMatchObject({ status: 422, error: "household_merged" });
    });
  });

  it("a pickup and a merge at the same moment never leave a pickup on the merged record", async () => {
    for (let i = 0; i < 5; i++) {
      const { orgId, coordinator, volunteer, candidate, a, b } = await setup();
      const round = await makeRound(db, { organisationId: orgId, createdById: coordinator.userId });
      const [, picked] = await Promise.all([
        mergeCandidate(db, coordinator, candidate.id, a.householdId),
        recordPickup(db, volunteer, { roundId: round.id, householdCode: b.code }),
      ]);
      expect([201, 422]).toContain(picked.status);
      const onMerged = await db.pickup.count({ where: { householdId: b.householdId, voidedAt: null } });
      const merged = await db.household.findUniqueOrThrow({ where: { id: b.householdId } });
      if (merged.status === "MERGED") expect(onMerged).toBe(0);
    }
  });
});
