// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db";
import { normalizeName } from "@/lib/normalize";
import { lookupByCode, normaliseCode, searchHouseholds } from "@/lib/pickup-lookup";
import { recordPickup, type Actor } from "@/lib/pickups";
import { generateHouseholds } from "../prisma/seed-data/households";
import { makeHousehold, makeOrganisation, makeRound, makeUser } from "./helpers/factory";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe("small helpers", () => {
  it("cleans typed card codes", () => {
    expect(normaliseCode(" al-7k3m-q9tx ")).toBe("AL-7K3M-Q9TX");
    expect(normaliseCode("AL ٧K3M")).toBe("AL7K3M");
  });
});

describe.skipIf(!TEST_DB)("pickup lookup and search (MR-13, MR-14)", () => {
  let db: PrismaClient;
  let orgId: string;
  let volunteer: Actor;
  let roundId: string;

  // A household with a known name and phone.
  const household = async (opts: { name?: string; phone?: string; area?: string; members?: number; status?: "ACTIVE" | "MERGED" | "INACTIVE"; org?: string; by?: string } = {}) => {
    const h = await makeHousehold(db, {
      organisationId: opts.org ?? orgId,
      registeredById: opts.by ?? volunteer.userId,
      area: opts.area,
      members: opts.members ?? 3,
      status: opts.status,
    });
    if (opts.name || opts.phone) {
      return db.household.update({
        where: { id: h.id },
        data: {
          ...(opts.name ? { headName: opts.name, headNameNormalized: normalizeName(opts.name) } : {}),
          ...(opts.phone ? { phone: opts.phone, phoneNormalized: opts.phone } : {}),
        },
      });
    }
    return h;
  };

  beforeAll(async () => {
    db = createPrismaClient(TEST_DB);
    orgId = (await makeOrganisation(db)).id;
    const v = await makeUser(db, orgId, "VOLUNTEER", "Rami");
    volunteer = { userId: v.id, role: "VOLUNTEER", organisationId: orgId };
    const coord = await makeUser(db, orgId, "COORDINATOR");
    roundId = (await makeRound(db, { organisationId: orgId, createdById: coord.id, eligibility: { areas: ["Tripoli", "Mina"], minHouseholdSize: 2 } })).id;
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  describe("lookupByCode", () => {
    it("shows an eligible household with its details", async () => {
      const h = await household({ name: "Mohammad Khalil", phone: "+96170123412" });
      const res = await lookupByCode(db, volunteer, roundId, h.code);
      expect(res.state).toBe("eligible");
      if (res.state !== "eligible") return;
      expect(res.household).toEqual({ id: h.id, code: h.code, headName: "Mohammad Khalil", area: expect.any(String), size: 3 });
    });

    it("never sends the phone to the screen, masked or not (HK-16)", async () => {
      const h = await household({ name: "Mohammad Khalil", phone: "+96170123412" });
      const res = await lookupByCode(db, volunteer, roundId, h.code);
      expect(JSON.stringify(res)).not.toMatch(/phone|0123412|•/i);
      const found = await searchHouseholds(db, volunteer, roundId, "70123412");
      expect(found.status === 200 && found.results.some((r) => r.household.id === h.id)).toBe(true);
      expect(JSON.stringify(found)).not.toMatch(/phone|0123412|•/i);
    });

    it("accepts a code typed in lower case with spaces", async () => {
      const h = await household();
      expect((await lookupByCode(db, volunteer, roundId, `  ${h.code.toLowerCase()} `)).state).toBe("eligible");
    });

    it("shows who, when and where after a pickup, with the proxy but not their ID (HK-16)", async () => {
      const h = await household();
      const proxy = { name: "Samir", relation: "neighbour", idOrNote: "ID 1234" };
      await recordPickup(db, volunteer, { roundId, householdCode: h.code, point: "Table 2", proxy });
      const res = await lookupByCode(db, volunteer, roundId, h.code);
      expect(res.state).toBe("collected");
      if (res.state !== "collected") return;
      expect(res.existing).toMatchObject({ volunteer: "Rami", point: "Table 2", proxy: { ...proxy, idOrNote: null } });
    });

    it("gives the exact rule that fails", async () => {
      const wrongArea = await household({ area: "Beddawi" });
      const tooSmall = await household({ members: 1 });
      expect(await lookupByCode(db, volunteer, roundId, wrongArea.code)).toMatchObject({ state: "not_eligible", reason: "area" });
      expect(await lookupByCode(db, volunteer, roundId, tooSmall.code)).toMatchObject({ state: "not_eligible", reason: "household_size" });
    });

    it("flags merged households and unknown cards", async () => {
      const merged = await household({ status: "MERGED" });
      expect((await lookupByCode(db, volunteer, roundId, merged.code)).state).toBe("merged");
      expect((await lookupByCode(db, volunteer, roundId, "AL-NOPE-0000")).state).toBe("not_found");
    });

    it("treats anything that can't be a card code as unknown (KAN-61)", async () => {
      expect((await lookupByCode(db, volunteer, roundId, "A".repeat(5000))).state).toBe("not_found");
      expect((await lookupByCode(db, volunteer, roundId, 42 as never)).state).toBe("not_found");
    });

    it("never shows another organisation's household or round", async () => {
      const otherOrg = (await makeOrganisation(db)).id;
      const otherUser = await makeUser(db, otherOrg, "COORDINATOR");
      const theirs = await household({ org: otherOrg, by: otherUser.id });
      expect((await lookupByCode(db, volunteer, roundId, theirs.code)).state).toBe("not_found");
      const theirRound = await makeRound(db, { organisationId: otherOrg, createdById: otherUser.id });
      expect((await lookupByCode(db, volunteer, theirRound.id, "x")).state).toBe("round_not_found");
    });

    it("refuses when the round is not open", async () => {
      const coord = await makeUser(db, orgId, "COORDINATOR");
      const draft = await makeRound(db, { organisationId: orgId, createdById: coord.id, status: "DRAFT" });
      expect((await lookupByCode(db, volunteer, draft.id, "x")).state).toBe("round_not_open");
    });

    it("refuses, rather than showing everyone as eligible, when the round's rules can't be read", async () => {
      const coord = await makeUser(db, orgId, "COORDINATOR");
      const broken = await makeRound(db, { organisationId: orgId, createdById: coord.id });
      await db.$executeRaw`UPDATE "Round" SET "eligibility" = '"Tripoli"'::jsonb WHERE "id" = ${broken.id}`;
      expect((await lookupByCode(db, volunteer, broken.id, "x")).state).toBe("invalid_eligibility");
      expect(await searchHouseholds(db, volunteer, broken.id, "fatima")).toEqual({ status: 422, error: "invalid_eligibility" });
    });
  });

  describe("searchHouseholds", () => {
    let fatima: { id: string; code: string };
    beforeAll(async () => {
      fatima = await household({ name: "Fatmeh Haddad", phone: "+96103456785", area: "Mina" });
      await household({ name: "فاطمة الحداد", area: "Tripoli" });
    });

    const ids = async (q: string) => {
      const res = await searchHouseholds(db, volunteer, roundId, q);
      if (res.status !== 200) throw new Error(JSON.stringify(res));
      return res.results.map((r) => r.household.id);
    };

    it("finds a family by one word of the name, with spelling variants", async () => {
      expect(await ids("haddad")).toContain(fatima.id);
      expect(await ids("fatima")).toContain(fatima.id); // "Fatmeh" and "Fatima" normalise the same
      expect(await ids("hadad")).toContain(fatima.id); // typo still matches
    });

    it("finds Arabic names typed in Arabic", async () => {
      const res = await searchHouseholds(db, volunteer, roundId, "حداد");
      expect(res.status === 200 && res.results.some((r) => r.household.headName === "فاطمة الحداد")).toBe(true);
    });

    it("finds a family by part of the phone, with or without the 0", async () => {
      expect(await ids("03 456 785")).toContain(fatima.id);
      expect(await ids("6785")).toContain(fatima.id);
    });

    it("finds a family by the start of the card code", async () => {
      expect(await ids(fatima.code.slice(0, -2).toLowerCase())).toContain(fatima.id);
    });

    it("finds a card code with no digits in it", async () => {
      const h = await household({ name: "Rima Letters" });
      // Random letters so reruns against the same test database don't collide.
      const code = "AL-" + Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("");
      await db.household.update({ where: { id: h.id }, data: { code } });
      expect(await ids(code.slice(0, 7).toLowerCase())).toContain(h.id);
      expect(await ids(code)).toContain(h.id);
    });

    it("shows each result's status for this round", async () => {
      const res = await searchHouseholds(db, volunteer, roundId, "haddad");
      const row = res.status === 200 ? res.results.find((r) => r.household.id === fatima.id) : undefined;
      expect(row?.state).toBe("eligible");
    });

    it("hides merged households and other organisations", async () => {
      await household({ name: "Zeinab Merged", status: "MERGED" });
      expect(await ids("zeinab merged")).toHaveLength(0);
      const otherOrg = (await makeOrganisation(db)).id;
      const otherUser = await makeUser(db, otherOrg, "COORDINATOR");
      await household({ name: "Nadine Outsider", org: otherOrg, by: otherUser.id });
      expect(await ids("outsider")).toHaveLength(0);
    });

    it("asks for at least 2 characters", async () => {
      expect(await searchHouseholds(db, volunteer, roundId, "a")).toEqual({ status: 400, error: "query_too_short" });
    });

    it("copes with very long or non-text searches (KAN-61)", async () => {
      expect((await searchHouseholds(db, volunteer, roundId, "x".repeat(10000))).status).toBe(200);
      expect(await searchHouseholds(db, volunteer, roundId, null as never)).toEqual({ status: 400, error: "query_too_short" });
    });

    it("answers in under 1 second on the 500 seeded households", async () => {
      const org = (await makeOrganisation(db)).id;
      const coord = await makeUser(db, org, "COORDINATOR");
      const actor: Actor = { userId: coord.id, role: "COORDINATOR", organisationId: org };
      const suffix = org.slice(-6);
      const seeded = generateHouseholds({ count: 500 });
      await db.household.createMany({
        data: seeded.map((h) => ({
          organisationId: org,
          code: `${h.code}-${suffix}`,
          headName: h.headName,
          headNameNormalized: h.headNameNormalized,
          phone: h.phone,
          phoneNormalized: h.phoneNormalized,
          area: h.area,
          vulnerabilityFlags: h.vulnerabilityFlags,
          registeredById: coord.id,
        })),
      });
      const round = await makeRound(db, { organisationId: org, createdById: coord.id });
      const sample = seeded[123];
      for (const q of [sample.headName.split(" ").at(-1)!, sample.phoneNormalized?.slice(-6) ?? "70", "mohammad"]) {
        const t = performance.now();
        const res = await searchHouseholds(db, actor, round.id, q);
        expect(performance.now() - t).toBeLessThan(1000);
        expect(res.status).toBe(200);
      }
      const byName = await searchHouseholds(db, actor, round.id, sample.headName);
      expect(byName.status === 200 && byName.results.some((r) => r.household.code === `${sample.code}-${suffix}`)).toBe(true);
    });
  });
});
