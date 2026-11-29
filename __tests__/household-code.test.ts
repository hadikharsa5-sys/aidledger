// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import QRCode from "qrcode";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db";
import { CODE_ALPHABET, CODE_PATTERN, FIRST_PRINT_WINDOW_MS, canPrintCard, generateHouseholdCode, qrPayload } from "@/lib/household-code";
import type { Actor } from "@/lib/pickups";
import { makeHousehold, makeOrganisation, makeUser } from "./helpers/factory";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe("generateHouseholdCode (AH-11)", () => {
  it("matches the seed format: AL- and 6 characters", () => {
    for (let i = 0; i < 200; i++) expect(generateHouseholdCode()).toMatch(CODE_PATTERN);
  });

  it("never uses 0, O, 1 or I", () => {
    expect(CODE_ALPHABET).not.toMatch(/[0O1I]/);
    const many = Array.from({ length: 500 }, () => generateHouseholdCode()).join("");
    expect(many.replace(/^AL-|AL-/g, "")).not.toMatch(/[0O1I]/);
  });

  it("uses the random source it is given", () => {
    expect(generateHouseholdCode(() => 0)).toBe("AL-222222");
    expect(generateHouseholdCode((max) => max - 1)).toBe("AL-ZZZZZZ");
  });
});

describe("QR content (AH-11)", () => {
  const household = {
    code: "AL-7KQ3MX",
    headName: "Mhmd Haddad",
    phone: "03 412 587",
    area: "Tripoli",
  };

  it("holds only the household code", () => {
    expect(qrPayload(household)).toBe("AL-7KQ3MX");
  });

  it("the encoded QR contains exactly the code and nothing else", () => {
    const qr = QRCode.create(qrPayload(household), { errorCorrectionLevel: "M" });
    const text = (data: unknown) => (data instanceof Uint8Array ? Buffer.from(data).toString("utf8") : String(data));
    const encoded = qr.segments.map((s) => text((s as unknown as { data: unknown }).data)).join("");
    expect(encoded).toBe("AL-7KQ3MX");
    expect(encoded).not.toContain("Haddad");
    expect(encoded).not.toContain("412");
  });
});

describe("canPrintCard", () => {
  const org = "org-1";
  const now = new Date("2026-12-01T10:00:00Z");
  const household = (registeredById: string, ageMs: number) => ({
    organisationId: org,
    registeredById,
    createdAt: new Date(now.getTime() - ageMs),
  });
  const actor = (role: Actor["role"], userId = "u1", organisationId = org): Actor => ({ role, userId, organisationId });

  it("lets coordinators, managers and admins reprint any card in their organisation", () => {
    for (const role of ["COORDINATOR", "MANAGER", "ADMIN"] as const) {
      expect(canPrintCard(actor(role, "x"), household("u1", 30 * FIRST_PRINT_WINDOW_MS), now)).toBe(true);
    }
  });

  it("lets the volunteer who registered the family print its first card", () => {
    expect(canPrintCard(actor("VOLUNTEER"), household("u1", 60_000), now)).toBe(true);
  });

  it("doesn't let a volunteer reprint later, or print another volunteer's household", () => {
    expect(canPrintCard(actor("VOLUNTEER"), household("u1", FIRST_PRINT_WINDOW_MS + 1), now)).toBe(false);
    expect(canPrintCard(actor("VOLUNTEER"), household("u2", 60_000), now)).toBe(false);
  });

  it("never prints another organisation's card", () => {
    expect(canPrintCard(actor("ADMIN", "u1", "org-2"), household("u1", 0), now)).toBe(false);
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

  it("the database refuses two households with the same code", async () => {
    const orgId = (await makeOrganisation(db)).id;
    const userId = (await makeUser(db, orgId, "VOLUNTEER")).id;
    const first = await makeHousehold(db, { organisationId: orgId, registeredById: userId });
    await expect(
      db.household.create({
        data: { organisationId: orgId, code: first.code, headName: "X", headNameNormalized: "x", area: "A", registeredById: userId },
      })
    ).rejects.toMatchObject({ code: "P2002" });
  });
});
