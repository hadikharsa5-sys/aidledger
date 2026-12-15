// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { CURRENT_CONSENT_VERSION } from "@/lib/consent";
import { createPrismaClient } from "@/lib/db";
import { detectDuplicates, scanOrganisation, scorePair, THRESHOLD, type PairSide } from "@/lib/duplicates";
import { registerHousehold, type RegistrationInput } from "@/lib/households";
import { normalizeName } from "@/lib/normalize";
import { renormalizeHeadNames } from "@/lib/renormalize";
import type { Actor } from "@/lib/pickups";
import { generateHouseholds } from "@/prisma/seed-data/households";
import { makeOrganisation, makeUser } from "./helpers/factory";

const TEST_DB = process.env.TEST_DATABASE_URL;

const side = (o: Partial<PairSide> = {}): PairSide => ({ phoneNormalized: null, area: "Tripoli", memberNames: ["Ali Haddad"], ...o });

describe("scorePair (AH-12)", () => {
  it("a shared phone alone is enough to flag", () => {
    const r = scorePair(side({ phoneNormalized: "+9613123456", area: "Mina" }), side({ phoneNormalized: "+9613123456", area: "Saida" }), 0);
    expect(r.score).toBeGreaterThanOrEqual(THRESHOLD);
    expect(r.reasons.map((x) => x.code)).toEqual(["phone", "size"]);
  });

  it("flags the Arabic and Latin spelling of one family through the phone", () => {
    const a = side({ phoneNormalized: "+96170123456", memberNames: ["محمد مكي", "زينب مكي"] });
    const b = side({ phoneNormalized: "+96170123456", memberNames: ["Muhammad Makki", "زينب مكي"] });
    expect(scorePair(a, b, 0).score).toBeGreaterThanOrEqual(THRESHOLD);
  });

  it("flags a family registered again with the spouse as head (same members)", () => {
    const members = ["Rami Hamoud", "Ghada Hamoud", "Karim Hamoud"];
    const r = scorePair(side({ memberNames: members }), side({ memberNames: [...members].reverse() }), 0.3);
    expect(r.score).toBeGreaterThanOrEqual(THRESHOLD);
    expect(r.reasons.find((x) => x.code === "members")).toMatchObject({ shared: 3, total: 3, label: "3 of 3 members" });
  });

  it("matches member names after normalising (Mhmd = Mohammad, diacritics)", () => {
    const r = scorePair(side({ memberNames: ["Mhmd Saleh", "فاطِمة صالح"] }), side({ memberNames: ["Mohammad Saleh", "فاطمه صالح"] }), 0);
    expect(r.reasons.find((x) => x.code === "members")).toMatchObject({ shared: 2 });
  });

  it("does not flag two different families with different names in the same area", () => {
    const r = scorePair(side({ memberNames: ["Ali Haddad", "Sara Haddad"] }), side({ memberNames: ["Omar Khoury", "Lina Khoury", "Jad Khoury"] }), 0.2);
    expect(r.score).toBeLessThan(THRESHOLD);
  });

  it("does not count name similarity across areas", () => {
    const r = scorePair(side({ area: "Mina" }), side({ area: "Saida", memberNames: ["Ali Haddad", "X"] }), 1);
    expect(r.reasons.map((x) => x.code)).not.toContain("name");
    expect(r.score).toBeLessThan(THRESHOLD);
  });

  it("gives readable reasons", () => {
    const r = scorePair(side({ phoneNormalized: "+9613123456" }), side({ phoneNormalized: "+9613123456" }), 0.8);
    expect(r.reasons.map((x) => x.label)).toEqual(["Same phone", "Similar name", "Same area", "Same household size"]);
  });
});

describe.skipIf(!TEST_DB)("against Postgres", () => {
  let db: PrismaClient;
  beforeAll(() => {
    db = createPrismaClient(TEST_DB);
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  async function org() {
    const orgId = (await makeOrganisation(db)).id;
    const volunteer: Actor = { userId: (await makeUser(db, orgId, "VOLUNTEER")).id, role: "VOLUNTEER", organisationId: orgId };
    const register = async (o: Partial<RegistrationInput> = {}) => {
      const r = await registerHousehold(db, volunteer, {
        headName: "Ali Haddad",
        phone: null,
        area: "Tripoli",
        head: { sex: "MALE", ageBand: "AGE_40_59" },
        members: [],
        consent: { given: true, textVersion: CURRENT_CONSENT_VERSION },
        ...o,
      });
      if (r.status !== 201) throw new Error(`not registered: ${JSON.stringify(r)}`);
      return r;
    };
    return { orgId, volunteer, register };
  }
  const candidatesBetween = (a: string, b: string) =>
    db.duplicateCandidate.findMany({ where: { OR: [{ householdAId: a, householdBId: b }, { householdAId: b, householdBId: a }] } });

  it("registration flags a second registration with the same phone, with score and reasons", async () => {
    const { register } = await org();
    const first = await register({ headName: "Youssef Eissa", phone: "03 412 587" });
    const second = await register({ headName: "Yusuf Issa", phone: "+961 3 412587" });
    expect(first.possibleDuplicates).toBe(0);
    expect(second.possibleDuplicates).toBe(1);
    const [c] = await candidatesBetween(first.householdId, second.householdId);
    expect(c).toMatchObject({ householdAId: first.householdId, householdBId: second.householdId, status: "OPEN" });
    expect(c.score).toBeGreaterThanOrEqual(THRESHOLD);
    expect((c.reasons as { code: string }[]).map((r) => r.code)).toContain("phone");
  });

  it("flags the same name in the same area with swapped word order", async () => {
    const { register } = await org();
    const a = await register({ headName: "Kamal Deeb", area: "Mina" });
    const b = await register({ headName: "Deeb Kamal", area: "Mina" });
    expect(await candidatesBetween(a.householdId, b.householdId)).toHaveLength(1);
  });

  it("flags a family registered with the spouse as head, by its members", async () => {
    const { register } = await org();
    const kids = [
      { name: "Karim Hamoud", relation: "child", sex: "MALE", ageBand: "AGE_5_17" },
      { name: "Lina Hamoud", relation: "child", sex: "FEMALE", ageBand: "AGE_0_4" },
    ];
    const a = await register({ headName: "Rami Hamoud", area: "Saida", members: [{ name: "Ghada Hamoud", relation: "spouse", sex: "FEMALE", ageBand: "AGE_18_39" }, ...kids] });
    const b = await register({
      headName: "Ghada Hamoud",
      area: "Saida",
      head: { sex: "FEMALE", ageBand: "AGE_18_39" },
      members: [{ name: "Rami Hamoud", relation: "spouse", sex: "MALE", ageBand: "AGE_40_59" }, ...kids],
    });
    expect(b.possibleDuplicates).toBe(1);
    expect(await candidatesBetween(a.householdId, b.householdId)).toHaveLength(1);
  });

  it("flags the Arabic and Latin spelling of one family without a phone (AH-17)", async () => {
    const { register } = await org();
    const a = await register({ headName: "محمد حداد", area: "Zahle" });
    const b = await register({ headName: "Mohamad Haddad", area: "Zahle" });
    expect(b.possibleDuplicates).toBe(1);
    const [c] = await candidatesBetween(a.householdId, b.householdId);
    expect((c.reasons as { code: string }[]).map((r) => r.code)).toContain("name");
  });

  it("renormalising updates old forms and then changes nothing (AH-17)", async () => {
    const { register } = await org();
    const a = await register({ headName: "فاطمة المصري", area: "Zahle" });
    await db.household.update({ where: { id: a.householdId }, data: { headNameNormalized: "old form" } });
    const first = await renormalizeHeadNames(db);
    expect(first.updated).toBeGreaterThanOrEqual(1);
    const row = await db.household.findUniqueOrThrow({ where: { id: a.householdId } });
    expect(row.headNameNormalized).toBe(normalizeName("Fatima Masri"));
    expect((await renormalizeHeadNames(db)).updated).toBe(0);
  });

  it("does not flag different families", async () => {
    const { register } = await org();
    await register({ headName: "Ali Haddad", phone: "03 111 111", area: "Mina" });
    const b = await register({ headName: "Omar Khoury", phone: "03 222 222", area: "Mina", members: [{ name: "Sara Khoury", relation: "spouse", sex: "FEMALE", ageBand: "AGE_18_39" }] });
    expect(b.possibleDuplicates).toBe(0);
  });

  it("never compares households of another organisation", async () => {
    const one = await org();
    const two = await org();
    await one.register({ headName: "Ali Haddad", phone: "03 412 587" });
    const r = await two.register({ headName: "Ali Haddad", phone: "03 412 587" });
    expect(r.possibleDuplicates).toBe(0);
  });

  it("ignores merged and inactive households", async () => {
    const { register } = await org();
    const a = await register({ phone: "03 412 587" });
    await db.household.update({ where: { id: a.householdId }, data: { status: "INACTIVE" } });
    expect((await register({ phone: "03 412 587" })).possibleDuplicates).toBe(0);
  });

  it("never flags a dismissed pair again", async () => {
    const { orgId, register } = await org();
    const a = await register({ phone: "03 412 587" });
    const b = await register({ phone: "03 412 587" });
    await db.duplicateCandidate.updateMany({ where: { householdBId: b.householdId }, data: { status: "DISMISSED" } });
    expect(await detectDuplicates(db, a.householdId)).toHaveLength(0);
    expect(await detectDuplicates(db, b.householdId)).toHaveLength(0);
    await scanOrganisation(db, orgId);
    const pair = await candidatesBetween(a.householdId, b.householdId);
    expect(pair).toHaveLength(1);
    expect(pair[0].status).toBe("DISMISSED");
  });

  it("scanning twice creates nothing new", async () => {
    const { orgId, register } = await org();
    await register({ phone: "03 412 587" });
    await register({ phone: "03 412 587" });
    const first = await scanOrganisation(db, orgId);
    const second = await scanOrganisation(db, orgId);
    expect(first.candidates).toBe(0);
    expect(second.candidates).toBe(0);
    expect(await db.duplicateCandidate.count({ where: { householdA: { organisationId: orgId } } })).toBe(1);
  });

  it("checks a new household in under 1 second with 500 households in the organisation", async () => {
    const { orgId, volunteer, register } = await org();
    const seeded = generateHouseholds({ count: 500 });
    await db.household.createMany({
      data: seeded.map((h) => ({
        id: `${orgId}_${h.code}`,
        organisationId: orgId,
        code: `${h.code}-${orgId.slice(-6)}`,
        headName: h.headName,
        headNameNormalized: h.headNameNormalized,
        phone: h.phone,
        phoneNormalized: h.phoneNormalized,
        area: h.area,
        registeredById: volunteer.userId,
      })),
    });
    await db.member.createMany({ data: seeded.flatMap((h) => h.members.map((m) => ({ householdId: `${orgId}_${h.code}`, name: m.name, relation: m.relation }))) });
    const target = seeded[123];
    const r = await register({ headName: target.headName, phone: target.phone, area: target.area });
    const started = performance.now();
    await detectDuplicates(db, r.householdId);
    expect(performance.now() - started).toBeLessThan(1000);
  }, 60_000);
});
