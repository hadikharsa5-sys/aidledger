// @vitest-environment node
import bcrypt from "bcryptjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db";
import { loadActor, verifyCredentials } from "@/lib/credentials";
import { makeOrganisation } from "./helpers/factory";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("verifyCredentials", () => {
  let db: PrismaClient;
  let orgId: string;
  let email: string;

  beforeAll(async () => {
    db = createPrismaClient(TEST_DB);
    orgId = (await makeOrganisation(db)).id;
    email = `coord-${Date.now()}@test.aidledger`;
    await db.user.create({
      data: { organisationId: orgId, name: "Rana", email, role: "COORDINATOR", passwordHash: await bcrypt.hash("right-password", 10) },
    });
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("logs in with the right password and returns role and organisation", async () => {
    expect(await verifyCredentials(db, email, "right-password")).toMatchObject({
      name: "Rana",
      email,
      role: "COORDINATOR",
      organisationId: orgId,
    });
  });

  it("stores passwords hashed, never as typed", async () => {
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    expect(user.passwordHash).not.toBe("right-password");
    expect(user.passwordHash).toMatch(/^\$2[aby]\$/);
  });

  it("ignores case and spaces around the email", async () => {
    expect(await verifyCredentials(db, `  ${email.toUpperCase()} `, "right-password")).not.toBeNull();
  });

  it("refuses a wrong password", async () => {
    expect(await verifyCredentials(db, email, "wrong-password")).toBeNull();
  });

  it("refuses an unknown email", async () => {
    expect(await verifyCredentials(db, "nobody@test.aidledger", "right-password")).toBeNull();
  });

  it("refuses missing or non-text fields", async () => {
    expect(await verifyCredentials(db, "", "right-password")).toBeNull();
    expect(await verifyCredentials(db, email, "")).toBeNull();
    expect(await verifyCredentials(db, undefined, undefined)).toBeNull();
  });

  it("refuses a deactivated user", async () => {
    const off = `off-${Date.now()}@test.aidledger`;
    await db.user.create({
      data: { organisationId: orgId, name: "Off", email: off, active: false, passwordHash: await bcrypt.hash("pw", 10) },
    });
    expect(await verifyCredentials(db, off, "pw")).toBeNull();
  });

  describe("loadActor (KAN-61)", () => {
    it("reads the role and organisation from the database, not the session", async () => {
      const u = await db.user.create({
        data: { organisationId: orgId, name: "Moved", email: `moved-${Date.now()}@test.aidledger`, role: "COORDINATOR", passwordHash: "x" },
      });
      expect(await loadActor(db, u.id)).toEqual({ userId: u.id, role: "COORDINATOR", organisationId: orgId });
      // Demoted after logging in: the next request already has the new role.
      await db.user.update({ where: { id: u.id }, data: { role: "VOLUNTEER" } });
      expect(await loadActor(db, u.id)).toMatchObject({ role: "VOLUNTEER" });
    });

    it("treats a user deactivated after logging in as logged out", async () => {
      const u = await db.user.create({
        data: { organisationId: orgId, name: "Gone", email: `gone-${Date.now()}@test.aidledger`, passwordHash: "x" },
      });
      expect(await loadActor(db, u.id)).not.toBeNull();
      await db.user.update({ where: { id: u.id }, data: { active: false } });
      expect(await loadActor(db, u.id)).toBeNull();
    });

    it("returns null for no user, an unknown id or a non-text id", async () => {
      expect(await loadActor(db, undefined)).toBeNull();
      expect(await loadActor(db, "no-such-user")).toBeNull();
      expect(await loadActor(db, 42)).toBeNull();
    });
  });
});
