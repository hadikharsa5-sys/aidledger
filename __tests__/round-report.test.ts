// @vitest-environment node
// MH-13: round report. Every expected number below was worked out by hand from
// the small fixture in beforeAll, so the test checks the query against an
// independent count, not against itself.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db";
import type { Actor } from "@/lib/pickups";
import { getRoundReport, type RoundReport } from "@/lib/round-report";
import { makeHousehold, makeOrganisation, makeRound, makeUser } from "./helpers/factory";

const TEST_DB = process.env.TEST_DATABASE_URL;
const DAY = 24 * 60 * 60 * 1000;

describe.skipIf(!TEST_DB)("getRoundReport against Postgres", () => {
  let db: PrismaClient;
  let orgId: string;
  let volunteer: Actor;
  let coordinator: Actor;
  let manager: Actor;
  let roundId: string;
  let report: RoundReport;

  beforeAll(async () => {
    db = createPrismaClient(TEST_DB);
    orgId = (await makeOrganisation(db)).id;
    const vol = await makeUser(db, orgId, "VOLUNTEER", "Volunteer One");
    volunteer = { userId: vol.id, role: "VOLUNTEER", organisationId: orgId };
    coordinator = { userId: (await makeUser(db, orgId, "COORDINATOR")).id, role: "COORDINATOR", organisationId: orgId };
    manager = { userId: (await makeUser(db, orgId, "MANAGER")).id, role: "MANAGER", organisationId: orgId };

    const round = await makeRound(db, {
      organisationId: orgId,
      createdById: coordinator.userId,
      eligibility: { areas: ["Mina", "Tabbaneh"] },
      items: [
        { name: "Food parcel", qty: 1 },
        { name: "Hygiene kit", qty: 2 },
      ],
    });
    roundId = round.id;
    const itemsGiven = [
      { name: "Food parcel", quantity: 1 },
      { name: "Hygiene kit", quantity: 2 },
    ];

    const hh = (area: string, flags: Parameters<typeof makeHousehold>[1]["flags"] = []) =>
      makeHousehold(db, { organisationId: orgId, registeredById: vol.id, area, flags });
    const a = await hh("Mina", ["ELDERLY", "DISABILITY"]); // collects herself
    const b = await hh("Mina"); // a neighbour collects for them
    const c = await hh("Tabbaneh", ["SINGLE_PARENT"]); // pickup voided: not reached
    const d = await hh("Tabbaneh", ["ELDERLY"]); // recorded offline two days ago, synced now
    await hh("Tabbaneh"); // e: expected, never came
    await hh("Qobbeh", ["DISPLACED"]); // f: outside the round's areas, not expected

    const now = Date.now();
    const pickup = (householdId: string, recordedAt: Date, extra: object = {}) =>
      db.pickup.create({ data: { roundId, householdId, volunteerId: vol.id, itemsGiven, recordedAt, ...extra } });
    await pickup(a.id, new Date(now - 2 * 60 * 60 * 1000), { point: "Table 1" });
    await pickup(b.id, new Date(now - 60 * 60 * 1000), {
      proxyName: "Rana Proxy",
      proxyRelation: "neighbour",
      proxyIdOrNote: "ID 12345",
    });
    await pickup(c.id, new Date(now - 30 * 60 * 1000), {
      voidedAt: new Date(),
      voidedById: coordinator.userId,
      voidReason: "Scanned the wrong card",
    });
    await pickup(d.id, new Date(now - 2 * DAY)); // offline: recordedAt well before createdAt

    const res = await getRoundReport(db, coordinator, roundId);
    if (res.status !== 200) throw new Error(`report failed: ${JSON.stringify(res)}`);
    report = res.report;
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it("counts expected and reached households (voided pickup excluded, offline pickup included)", () => {
    // Expected: a, b, c, d, e (Mina or Tabbaneh). Reached: a, b, d.
    expect(report.totals).toEqual({ expected: 5, reached: 3, reachedExpected: 3 });
  });

  it("sums the items handed out from the pickups' snapshots", () => {
    // 3 pickups × (1 food parcel + 2 hygiene kits); the voided one adds nothing.
    expect(report.items).toEqual([
      { name: "Food parcel", quantity: 3 },
      { name: "Hygiene kit", quantity: 6 },
    ]);
  });

  it("breaks expected and reached down by area", () => {
    expect(report.byArea).toEqual([
      { area: "Mina", expected: 2, reached: 2 },
      { area: "Tabbaneh", expected: 3, reached: 1 },
    ]);
  });

  it("breaks expected and reached down by vulnerability flag, matching the seeded flags", () => {
    const row = Object.fromEntries(report.byVulnerability.map((r) => [r.flag, { expected: r.expected, reached: r.reached }]));
    expect(row).toEqual({
      ELDERLY: { expected: 2, reached: 2 }, // a, d
      DISABILITY: { expected: 1, reached: 1 }, // a
      SINGLE_PARENT: { expected: 1, reached: 0 }, // c (voided)
      CHRONIC_ILLNESS: { expected: 0, reached: 0 },
      DISPLACED: { expected: 0, reached: 0 }, // f is outside the round
      LARGE_FAMILY: { expected: 0, reached: 0 },
      OTHER: { expected: 0, reached: 0 },
      NONE: { expected: 2, reached: 1 }, // b, e
    });
  });

  it("logs one receipt per pickup in the order they happened, without names or phones", () => {
    expect(report.receipts.map((r) => r.collector)).toEqual([
      { type: "self" }, // d, offline two days ago
      { type: "self" }, // a
      { type: "proxy", relation: "neighbour" }, // b
    ]);
    expect(report.receipts.every((r) => r.volunteer === "Volunteer One")).toBe(true);
    expect(report.receipts[1].point).toBe("Table 1");
    expect(report.receipts.every((r) => /^AL-/.test(r.householdCode))).toBe(true);

    const text = JSON.stringify(report.receipts);
    expect(text).not.toContain("Test Family"); // household head name
    expect(text).not.toContain("Rana Proxy"); // proxy name
    expect(text).not.toContain("12345"); // proxy ID
  });

  it("still counts a reached household that no longer qualifies, but not as expected", async () => {
    // Its own area, so the families from beforeAll aren't expected here.
    const r = await makeRound(db, { organisationId: orgId, createdById: coordinator.userId, eligibility: { areas: ["Bab al-Ramel"] } });
    const h = await makeHousehold(db, { organisationId: orgId, registeredById: volunteer.userId, area: "Bab al-Ramel" });
    await db.pickup.create({ data: { roundId: r.id, householdId: h.id, volunteerId: volunteer.userId, itemsGiven: [] } });
    await db.household.update({ where: { id: h.id }, data: { status: "MERGED" } });

    const res = await getRoundReport(db, manager, r.id);
    expect(res.status).toBe(200);
    if (res.status === 200) expect(res.report.totals).toEqual({ expected: 0, reached: 1, reachedExpected: 0 });
  });

  it("is for managers, coordinators and admins only", async () => {
    expect((await getRoundReport(db, volunteer, roundId)).status).toBe(403);
    expect((await getRoundReport(db, manager, roundId)).status).toBe(200);
  });

  it("hides another organisation's round", async () => {
    const other = await makeOrganisation(db);
    const outsider: Actor = { userId: (await makeUser(db, other.id, "MANAGER")).id, role: "MANAGER", organisationId: other.id };
    expect(await getRoundReport(db, outsider, roundId)).toEqual({ status: 404, error: "round_not_found" });
  });

  it("refuses a round whose saved rules can't be read", async () => {
    const r = await makeRound(db, { organisationId: orgId, createdById: coordinator.userId });
    await db.round.update({ where: { id: r.id }, data: { eligibility: { flags: ["RICH"] } } });
    expect((await getRoundReport(db, coordinator, r.id)).status).toBe(422);
  });
});
