// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db";
import { getOfflineRound } from "@/lib/offline-round";
import { recordPickup, type Actor } from "@/lib/pickups";
import { HOUSEHOLD_FIELD_PERMISSIONS } from "@/lib/visibility";
import { makeHousehold, makeOrganisation, makeRound, makeUser } from "./helpers/factory";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("getOfflineRound (HK-23)", () => {
  let db: PrismaClient;
  let orgId: string;
  let volunteer: Actor;
  let coordinator: Actor;

  beforeAll(async () => {
    db = createPrismaClient(TEST_DB);
    orgId = (await makeOrganisation(db)).id;
    volunteer = { userId: (await makeUser(db, orgId, "VOLUNTEER", "Rami")).id, role: "VOLUNTEER", organisationId: orgId };
    coordinator = { userId: (await makeUser(db, orgId, "COORDINATOR")).id, role: "COORDINATOR", organisationId: orgId };
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  const openRound = () =>
    makeRound(db, { organisationId: orgId, createdById: coordinator.userId, eligibility: { areas: ["Mina"], minHouseholdSize: 2 } });

  it("keeps only the round's eligible households, with who already collected", async () => {
    const round = await openRound();
    const inArea = await makeHousehold(db, { organisationId: orgId, registeredById: volunteer.userId, area: "Mina", members: 3 });
    const collected = await makeHousehold(db, { organisationId: orgId, registeredById: volunteer.userId, area: "Mina", members: 2 });
    const otherArea = await makeHousehold(db, { organisationId: orgId, registeredById: volunteer.userId, area: "Beddawi", members: 3 });
    const tooSmall = await makeHousehold(db, { organisationId: orgId, registeredById: volunteer.userId, area: "Mina", members: 1 });
    const merged = await makeHousehold(db, { organisationId: orgId, registeredById: volunteer.userId, area: "Mina", members: 3, status: "MERGED" });
    await recordPickup(db, volunteer, { roundId: round.id, householdCode: collected.code, point: "Table 2" });

    const res = await getOfflineRound(db, volunteer, round.id);
    if (res.status !== 200) throw new Error(res.error);
    const codes = res.round.households.map((h) => h.code);
    expect(codes).toEqual(expect.arrayContaining([inArea.code, collected.code]));
    expect(codes).not.toContain(otherArea.code);
    expect(codes).not.toContain(tooSmall.code);
    expect(codes).not.toContain(merged.code);
    expect(res.round.households.find((h) => h.code === inArea.code)).toMatchObject({ headName: "Test Family", nameKey: "test family", size: 3, collected: null });
    expect(res.round.households.find((h) => h.code === collected.code)?.collected).toMatchObject({ volunteer: "Rami", point: "Table 2", proxy: null });
  });

  it("holds only what a volunteer may see, even for a coordinator (HK-16)", async () => {
    const round = await openRound();
    const h = await makeHousehold(db, { organisationId: orgId, registeredById: volunteer.userId, area: "Mina", members: 2, flags: ["DISPLACED"] });
    await db.household.update({ where: { id: h.id }, data: { phone: "03 456 785", phoneNormalized: "+9613456785", address: "Street 4", notes: "Lost papers" } });
    await recordPickup(db, coordinator, { roundId: round.id, householdCode: h.code, proxy: { name: "Samir", relation: "son", idOrNote: "Passport 99" } });

    const res = await getOfflineRound(db, coordinator, round.id);
    if (res.status !== 200) throw new Error(res.error);
    const saved = res.round.households.find((x) => x.code === h.code)!;
    expect(Object.keys(saved).sort()).toEqual(["area", "code", "collected", "headName", "id", "nameKey", "size"]);
    for (const field of Object.keys(HOUSEHOLD_FIELD_PERMISSIONS)) expect(saved).not.toHaveProperty(field);
    expect(saved.collected?.proxy).toEqual({ name: "Samir", relation: "son", idOrNote: null });
    const json = JSON.stringify(res);
    for (const secret of ["456785", "Street 4", "Lost papers", "DISPLACED", "Passport 99", "Member 2"]) expect(json).not.toContain(secret);
  });

  it("gives nothing for a round that isn't open, or isn't ours", async () => {
    const closed = await makeRound(db, { organisationId: orgId, createdById: coordinator.userId, status: "CLOSED" });
    expect(await getOfflineRound(db, volunteer, closed.id)).toEqual({ status: 422, error: "round_not_open" });

    const otherOrg = (await makeOrganisation(db)).id;
    const theirs = await makeRound(db, { organisationId: otherOrg, createdById: (await makeUser(db, otherOrg, "COORDINATOR")).id });
    expect(await getOfflineRound(db, volunteer, theirs.id)).toEqual({ status: 404, error: "round_not_found" });
  });
});
