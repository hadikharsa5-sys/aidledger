// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient, Role } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db";
import { getHousehold } from "@/lib/households";
import { normalizeName } from "@/lib/normalize";
import { lookupByCode, searchHouseholds } from "@/lib/pickup-lookup";
import { listPickups, recordPickup, type Actor } from "@/lib/pickups";
import { getExpectedList } from "@/lib/rounds";
import { hideRestrictedFields, HOUSEHOLD_FIELD_PERMISSIONS, shownProxy } from "@/lib/visibility";
import { makeOrganisation, makeRound, makeUser } from "./helpers/factory";

// HK-16: volunteers see name, area, code, size and pickup status, nothing else.

const TEST_DB = process.env.TEST_DATABASE_URL;
const ROLES: Role[] = ["ADMIN", "MANAGER", "COORDINATOR", "VOLUNTEER"];

const full = {
  code: "AL-ABCDEF",
  headName: "Fatmeh Haddad",
  area: "Mina",
  phone: "03 456 785",
  address: "Street 4",
  notes: "Lost papers",
  members: [{ name: "Karim Haddad" }],
  flags: ["DISPLACED"],
};

describe("hideRestrictedFields", () => {
  it.each(ROLES.filter((r) => r !== "VOLUNTEER"))("leaves everything for %s", (role) => {
    expect(hideRestrictedFields(role, full)).toEqual(full);
  });

  it("blanks every restricted field for volunteers", () => {
    const shown = hideRestrictedFields("VOLUNTEER", full);
    for (const field of Object.keys(HOUSEHOLD_FIELD_PERMISSIONS)) expect(shown).toHaveProperty(field, null);
    expect(shown).toMatchObject({ code: "AL-ABCDEF", headName: "Fatmeh Haddad", area: "Mina" });
  });

  it("doesn't add fields the object didn't have", () => {
    expect(hideRestrictedFields("VOLUNTEER", { code: "AL-ABCDEF" })).toEqual({ code: "AL-ABCDEF" });
  });

  it("does not change the object it was given", () => {
    hideRestrictedFields("VOLUNTEER", full);
    expect(full.phone).toBe("03 456 785");
  });
});

describe("shownProxy", () => {
  const row = { proxyName: "Samir", proxyRelation: "neighbour", proxyIdOrNote: "ID 1234" };

  it("keeps the proxy's ID from volunteers", () => {
    expect(shownProxy("VOLUNTEER", row)).toEqual({ name: "Samir", relation: "neighbour", idOrNote: null });
    expect(shownProxy("COORDINATOR", row)).toEqual({ name: "Samir", relation: "neighbour", idOrNote: "ID 1234" });
  });

  it("is null when the household came itself", () => {
    expect(shownProxy("ADMIN", { proxyName: null, proxyRelation: null, proxyIdOrNote: null })).toBeNull();
  });
});

describe.skipIf(!TEST_DB)("what a volunteer receives, per endpoint", () => {
  let db: PrismaClient;
  let actors: Record<Role, Actor>;
  let householdId: string;
  let code: string;
  let roundId: string;

  // Every value a volunteer must never receive.
  const SECRETS = ["456785", "Street 4", "Lost papers", "Karim", "DISPLACED", "Passport 99"];
  const expectNoSecrets = (value: unknown) => {
    const json = JSON.stringify(value);
    for (const s of SECRETS) expect(json).not.toContain(s);
  };

  beforeAll(async () => {
    db = createPrismaClient(TEST_DB);
    const orgId = (await makeOrganisation(db)).id;
    const entries = await Promise.all(
      ROLES.map(async (role) => [role, { userId: (await makeUser(db, orgId, role)).id, role, organisationId: orgId }] as const)
    );
    actors = Object.fromEntries(entries) as Record<Role, Actor>;
    const h = await db.household.create({
      data: {
        organisationId: orgId,
        code: `AL-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        headName: "Fatmeh Haddad",
        headNameNormalized: normalizeName("Fatmeh Haddad"),
        phone: "03 456 785",
        phoneNormalized: "+9613456785",
        area: "Mina",
        address: "Street 4",
        notes: "Lost papers",
        vulnerabilityFlags: ["DISPLACED"],
        registeredById: actors.VOLUNTEER.userId,
        members: { create: [{ name: "Fatmeh Haddad", relation: "head" }, { name: "Karim Haddad", relation: "child" }] },
      },
    });
    householdId = h.id;
    code = h.code;
    roundId = (await makeRound(db, { organisationId: orgId, createdById: actors.COORDINATOR.userId })).id;
    const first = await recordPickup(db, actors.COORDINATOR, {
      roundId,
      householdCode: code,
      proxy: { name: "Samir", relation: "neighbour", idOrNote: "Passport 99" },
    });
    if (first.status !== 201) throw new Error("setup failed");
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("household page", async () => {
    const h = await getHousehold(db, actors.VOLUNTEER, householdId);
    expect(h).toMatchObject({ headName: "Fatmeh Haddad", area: "Mina", code, size: 2 });
    expectNoSecrets(h);
  });

  it("card lookup", async () => {
    const res = await lookupByCode(db, actors.VOLUNTEER, roundId, code);
    expect(res.state).toBe("collected");
    expectNoSecrets(res);
  });

  it("search, including a search by phone", async () => {
    for (const q of ["Fatmeh", "456785", code]) {
      const res = await searchHouseholds(db, actors.VOLUNTEER, roundId, q);
      expect(res.status === 200 && res.results.length).toBeGreaterThan(0);
      expectNoSecrets(res);
    }
  });

  it("recording a pickup that was already collected", async () => {
    const res = await recordPickup(db, actors.VOLUNTEER, { roundId, householdCode: code });
    expect(res.status).toBe(409);
    expectNoSecrets(res);
  });

  it("expected list and pickup list are refused", async () => {
    expect(await getExpectedList(db, actors.VOLUNTEER, roundId)).toEqual({ status: 403, error: "forbidden" });
    expect(await listPickups(db, actors.VOLUNTEER, roundId)).toEqual({ status: 403, error: "forbidden" });
  });

  it.each(["ADMIN", "MANAGER", "COORDINATOR"] as const)("%s sees the full household", async (role) => {
    const h = await getHousehold(db, actors[role], householdId);
    expect(h).toMatchObject({ phone: "03 456 785", address: "Street 4", notes: "Lost papers", flags: ["DISPLACED"] });
    expect(h?.members?.map((m) => m.name)).toContain("Karim Haddad");
  });
});
