// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { CURRENT_CONSENT_VERSION } from "@/lib/consent";
import { CODE_PATTERN, generateHouseholdCode } from "@/lib/household-code";
import {
  getHousehold,
  listKnownAreas,
  previewDuplicates,
  registerHousehold,
  registrationInputFromForm,
  validateRegistration,
  type RegistrationInput,
} from "@/lib/households";
import { createPrismaClient } from "@/lib/db";
import type { Actor } from "@/lib/pickups";
import { makeOrganisation, makeUser } from "./helpers/factory";

const TEST_DB = process.env.TEST_DATABASE_URL;

function input(overrides: Partial<RegistrationInput> = {}): RegistrationInput {
  return {
    headName: "Mhmd Haddad",
    phone: "03 412 587",
    area: "Tripoli - Qobbeh",
    address: "",
    notes: "",
    head: { sex: "MALE", ageBand: "AGE_40_59" },
    members: [
      { name: "زينب حداد", relation: "spouse", sex: "FEMALE", ageBand: "AGE_40_59" },
      { name: "Karim Haddad", relation: "child", sex: "MALE", ageBand: "AGE_5_17" },
    ],
    flags: ["LARGE_FAMILY", "DISPLACED"],
    consent: { given: true, textVersion: CURRENT_CONSENT_VERSION },
    ...overrides,
  };
}

describe("validateRegistration (AH-09 server validation)", () => {
  const field = (i: RegistrationInput) => {
    const r = validateRegistration(i);
    return r.ok ? null : r.field;
  };

  it("accepts a complete household", () => expect(field(input())).toBeNull());

  it("normalises the name and phone with the AH-07 module", () => {
    const r = validateRegistration(input({ headName: "  MHMD  Haddad ", phone: "+961 3 412587" }));
    expect(r.ok && r.value.headNameNormalized).toBe("mohammad haddad");
    expect(r.ok && r.value.phoneNormalized).toBe("+9613412587");
  });

  it("puts the head of household first in the member list", () => {
    const r = validateRegistration(input());
    expect(r.ok && r.value.members.map((m) => m.relation)).toEqual(["head", "spouse", "child"]);
    expect(r.ok && r.value.members[0].name).toBe("Mhmd Haddad");
  });

  it("allows a household with no phone", () => {
    const r = validateRegistration(input({ phone: "  " }));
    expect(r.ok && r.value.phone).toBeNull();
    expect(r.ok && r.value.phoneNormalized).toBeNull();
  });

  it.each<[string, Partial<RegistrationInput>, string]>([
    ["empty head name", { headName: "  " }, "headName"],
    ["head name too long", { headName: "a".repeat(121) }, "headName"],
    ["name with no letters", { headName: "ـــ" }, "headName"],
    ["invalid phone", { phone: "12" }, "phone"],
    ["foreign phone", { phone: "+33 6 12 34 56 78" }, "phone"],
    ["missing area", { area: "" }, "area"],
    ["address too long", { address: "x".repeat(201) }, "address"],
    ["notes too long", { notes: "x".repeat(501) }, "notes"],
    ["head without sex", { head: { sex: "", ageBand: "AGE_18_39" } }, "head"],
    ["head with unknown age band", { head: { sex: "MALE", ageBand: "AGE_100" } }, "head"],
    ["member without name", { members: [{ name: "", relation: "child", sex: "MALE", ageBand: "AGE_0_4" }] }, "members"],
    ["member with unknown relation", { members: [{ name: "A", relation: "boss", sex: "MALE", ageBand: "AGE_0_4" }] }, "members"],
    ["second head of household", { members: [{ name: "A", relation: "head", sex: "MALE", ageBand: "AGE_0_4" }] }, "members"],
    ["member without sex", { members: [{ name: "A", relation: "child", sex: "", ageBand: "AGE_0_4" }] }, "members"],
    ["member without age band", { members: [{ name: "A", relation: "child", sex: "MALE", ageBand: "" }] }, "members"],
    ["more than 30 members", { members: Array.from({ length: 30 }, () => ({ name: "A", relation: "child", sex: "MALE", ageBand: "AGE_0_4" })) }, "members"],
    ["4 vulnerability flags", { flags: ["ELDERLY", "DISABILITY", "DISPLACED", "OTHER"] }, "flags"],
    ["unknown flag", { flags: ["RICH"] }, "flags"],
  ])("rejects %s", (_name, override, expected) => {
    expect(field(input(override))).toBe(expected);
  });

  it("counts a flag sent twice only once", () => {
    const r = validateRegistration(input({ flags: ["ELDERLY", "ELDERLY", "DISPLACED", "OTHER"] }));
    expect(r.ok && r.value.flags).toEqual(["ELDERLY", "DISPLACED", "OTHER"]);
  });
});

describe("registrationInputFromForm", () => {
  it("reads repeated member fields in order", () => {
    const fd = new FormData();
    for (const [k, v] of [
      ["headName", "Ali"],
      ["headSex", "MALE"],
      ["headAgeBand", "AGE_18_39"],
      ["area", "Mina"],
      ["memberName", "Sara"],
      ["memberRelation", "child"],
      ["memberSex", "FEMALE"],
      ["memberAgeBand", "AGE_0_4"],
      ["memberName", "Omar"],
      ["memberRelation", "child"],
      ["memberSex", "MALE"],
      ["memberAgeBand", "AGE_5_17"],
      ["flags", "ELDERLY"],
      ["consent", "yes"],
      ["consentVersion", "v1"],
    ]) fd.append(k, v);
    const i = registrationInputFromForm(fd);
    expect(i.members).toEqual([
      { name: "Sara", relation: "child", sex: "FEMALE", ageBand: "AGE_0_4" },
      { name: "Omar", relation: "child", sex: "MALE", ageBand: "AGE_5_17" },
    ]);
    expect(i.consent).toEqual({ given: true, textVersion: "v1" });
    expect(i.flags).toEqual(["ELDERLY"]);
  });

  it("treats an unticked consent box as no consent", () => {
    const fd = new FormData();
    fd.append("consentVersion", "v1");
    expect(registrationInputFromForm(fd).consent.given).toBe(false);
  });
});

describe.skipIf(!TEST_DB)("against Postgres", () => {
  let db: PrismaClient;
  let orgId: string;
  let volunteer: Actor;
  let coordinator: Actor;
  let otherOrgCoordinator: Actor;

  beforeAll(async () => {
    db = createPrismaClient(TEST_DB);
    orgId = (await makeOrganisation(db)).id;
    volunteer = { userId: (await makeUser(db, orgId, "VOLUNTEER")).id, role: "VOLUNTEER", organisationId: orgId };
    coordinator = { userId: (await makeUser(db, orgId, "COORDINATOR")).id, role: "COORDINATOR", organisationId: orgId };
    const otherOrg = (await makeOrganisation(db)).id;
    otherOrgCoordinator = { userId: (await makeUser(db, otherOrg, "COORDINATOR")).id, role: "COORDINATOR", organisationId: otherOrg };
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  const countFor = (code: string) => db.household.count({ where: { code } });

  describe("registerHousehold (AH-09)", () => {
    it("saves the household, its members and the normalised name and phone", async () => {
      const r = await registerHousehold(db, volunteer, input({ headName: "Mhmd Haddad", phone: "03 412 587" }));
      expect(r.status).toBe(201);
      if (r.status !== 201) return;
      const h = await db.household.findUniqueOrThrow({ where: { id: r.householdId }, include: { members: true } });
      expect(h.organisationId).toBe(orgId);
      expect(h.registeredById).toBe(volunteer.userId);
      expect(h.headName).toBe("Mhmd Haddad");
      expect(h.headNameNormalized).toBe("mohammad haddad");
      expect(h.phone).toBe("03 412 587");
      expect(h.phoneNormalized).toBe("+9613412587");
      expect(h.vulnerabilityFlags.sort()).toEqual(["DISPLACED", "LARGE_FAMILY"]);
      expect(h.members).toHaveLength(3);
      expect(h.members.find((m) => m.relation === "head")).toMatchObject({ name: "Mhmd Haddad", sex: "MALE", ageBand: "AGE_40_59" });
    });

    it("gives the household a unique opaque code", async () => {
      const r = await registerHousehold(db, volunteer, input());
      expect(r.status === 201 && r.code).toMatch(CODE_PATTERN);
    });

    it("writes HOUSEHOLD_CREATED to the audit log, without the name or phone", async () => {
      const r = await registerHousehold(db, volunteer, input());
      if (r.status !== 201) throw new Error("not created");
      const rows = await db.auditLog.findMany({ where: { entity: "Household", entityId: r.householdId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ action: "HOUSEHOLD_CREATED", userId: volunteer.userId });
      expect(JSON.stringify(rows[0].after)).not.toMatch(/Haddad|412/);
    });

    it("returns the invalid field and saves nothing", async () => {
      const before = await db.household.count({ where: { organisationId: orgId } });
      const r = await registerHousehold(db, volunteer, input({ flags: ["ELDERLY", "DISABILITY", "DISPLACED", "OTHER"] }));
      expect(r).toMatchObject({ status: 400, error: "invalid", field: "flags" });
      expect(await db.household.count({ where: { organisationId: orgId } })).toBe(before);
    });

    it("refuses roles that can't register", async () => {
      const r = await registerHousehold(db, { ...volunteer, role: "UNKNOWN" as never }, input());
      expect(r).toEqual({ status: 403, error: "forbidden" });
    });

    it("tries another code when the first one is already taken", async () => {
      const first = await registerHousehold(db, volunteer, input());
      if (first.status !== 201) throw new Error("not created");
      let fresh = generateHouseholdCode();
      while (await db.household.findUnique({ where: { code: fresh } })) fresh = generateHouseholdCode();
      const codes = [first.code, fresh];
      const r = await registerHousehold(db, volunteer, input(), { makeCode: () => codes.shift()! });
      expect(r).toMatchObject({ status: 201, code: fresh });
      expect(await countFor(first.code)).toBe(1);
    });
  });

  describe("consent (AH-10, S3)", () => {
    it("stores the text version, the time and who recorded it", async () => {
      const before = new Date();
      const r = await registerHousehold(db, volunteer, input());
      if (r.status !== 201) throw new Error("not created");
      const consents = await db.consent.findMany({ where: { householdId: r.householdId } });
      expect(consents).toHaveLength(1);
      expect(consents[0].textVersion).toBe(CURRENT_CONSENT_VERSION);
      expect(consents[0].recordedById).toBe(volunteer.userId);
      expect(consents[0].givenAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
      expect(consents[0].withdrawnAt).toBeNull();
    });

    it.each([
      ["consent not given", { given: false, textVersion: CURRENT_CONSENT_VERSION }],
      ["an unknown text version", { given: true, textVersion: "v0" }],
      ["no consent at all", undefined],
    ])("rejects registration with %s and saves nothing", async (_name, consent) => {
      const counts = () =>
        Promise.all([
          db.household.count({ where: { organisationId: orgId } }),
          db.consent.count({ where: { household: { organisationId: orgId } } }),
          db.auditLog.count({ where: { action: "HOUSEHOLD_CREATED", userId: volunteer.userId } }),
        ]);
      const before = await counts();
      const r = await registerHousehold(db, volunteer, input({ consent: consent as RegistrationInput["consent"] }));
      expect(r).toEqual({ status: 422, error: "consent_required" });
      expect(await counts()).toEqual(before);
    });

    it("checks consent before anything else, even with invalid fields", async () => {
      const r = await registerHousehold(db, volunteer, input({ headName: "", consent: { given: false, textVersion: "v1" } }));
      expect(r.status).toBe(422);
    });

    it("every household in the test database has a consent record", async () => {
      const without = await db.household.count({ where: { organisationId: orgId, consents: { none: {} } } });
      expect(without).toBe(0);
    });
  });

  describe("getHousehold", () => {
    it("shows coordinators the contact details, members and flags", async () => {
      const r = await registerHousehold(db, volunteer, input({ address: "Street 4", notes: "Lost papers" }));
      if (r.status !== 201) throw new Error("not created");
      const h = await getHousehold(db, coordinator, r.householdId);
      expect(h).toMatchObject({ phone: "03 412 587", address: "Street 4", notes: "Lost papers", size: 3 });
      expect(h?.flags).toHaveLength(2);
      expect(h?.members?.map((m) => m.relation)).toEqual(["head", "spouse", "child"]);
      expect(h?.consent).toMatchObject({ textVersion: CURRENT_CONSENT_VERSION });
    });

    it("shows volunteers name, area, code and size only (HK-16)", async () => {
      const r = await registerHousehold(db, volunteer, input({ address: "Street 4", notes: "Lost papers" }));
      if (r.status !== 201) throw new Error("not created");
      const h = await getHousehold(db, volunteer, r.householdId);
      expect(h).toMatchObject({ headName: "Mhmd Haddad", area: "Tripoli - Qobbeh", code: r.code, size: 3 });
      expect(h).toMatchObject({ phone: null, address: null, notes: null, flags: null, members: null });
    });

    it("shows which household a merged one was merged into", async () => {
      const a = await registerHousehold(db, volunteer, input());
      const b = await registerHousehold(db, volunteer, input());
      if (a.status !== 201 || b.status !== 201) throw new Error("not created");
      await db.household.update({ where: { id: b.householdId }, data: { status: "MERGED", mergedIntoId: a.householdId } });
      const h = await getHousehold(db, coordinator, b.householdId);
      expect(h).toMatchObject({ status: "MERGED", mergedInto: { id: a.householdId, code: a.code } });
    });

    it("treats another organisation's household as not found", async () => {
      const r = await registerHousehold(db, volunteer, input());
      if (r.status !== 201) throw new Error("not created");
      expect(await getHousehold(db, otherOrgCoordinator, r.householdId)).toBeNull();
    });
  });

  describe("previewDuplicates (AH-13)", () => {
    it("warns about a likely duplicate before saving, with name, area and reasons only", async () => {
      await registerHousehold(db, volunteer, input({ headName: "Huda Jaber", phone: "70 555 123", area: "Mina" }));
      const r = await previewDuplicates(db, coordinator, input({ headName: "Hoda Jabir", phone: "+961 70 555123", area: "Mina" }));
      expect(r.status).toBe(200);
      if (r.status !== 200) return;
      expect(r.matches[0]).toEqual({ headName: "Huda Jaber", area: "Mina", registeredAt: expect.any(Date), reasons: expect.arrayContaining(["Same phone"]) });
      expect(Object.keys(r.matches[0]).sort()).toEqual(["area", "headName", "reasons", "registeredAt"]);
    });

    it("doesn't let a volunteer look up whose phone number it is", async () => {
      await registerHousehold(db, coordinator, input({ headName: "Phone Owner", phone: "71 222 333", area: "Akkar", members: [] }));
      const byPhone = input({ headName: "Someone Else", phone: "71 222 333", area: "Zahle", members: [] });
      expect(await previewDuplicates(db, volunteer, byPhone)).toEqual({ status: 200, matches: [] });
      const r = await previewDuplicates(db, coordinator, byPhone);
      expect(r.status === 200 && r.matches.map((m) => m.headName)).toContain("Phone Owner");
    });

    it("saves nothing", async () => {
      const counts = () => Promise.all([db.household.count({ where: { organisationId: orgId } }), db.duplicateCandidate.count()]);
      const before = await counts();
      await previewDuplicates(db, volunteer, input({ phone: "03 412 587" }));
      expect(await counts()).toEqual(before);
    });

    it("is empty for a new family", async () => {
      const r = await previewDuplicates(db, volunteer, input({ headName: "Zeina Unique", phone: "81 000 111", area: "Nowhere", members: [] }));
      expect(r).toEqual({ status: 200, matches: [] });
    });

    it("never looks at another organisation", async () => {
      await registerHousehold(db, otherOrgCoordinator, input({ headName: "Only There", phone: "76 444 333", area: "Tyre", members: [] }));
      const r = await previewDuplicates(db, volunteer, input({ headName: "Only There", phone: "76 444 333", area: "Tyre", members: [] }));
      expect(r).toEqual({ status: 200, matches: [] });
    });
  });

  it("listKnownAreas lists this organisation's areas only", async () => {
    await registerHousehold(db, otherOrgCoordinator, input({ area: "Somewhere else" }));
    const areas = await listKnownAreas(db, volunteer);
    expect(areas).toContain("Tripoli - Qobbeh");
    expect(areas).not.toContain("Somewhere else");
  });
});
