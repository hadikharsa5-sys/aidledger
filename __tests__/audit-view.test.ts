// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient, Role } from "@/generated/prisma/client";
import { exportAuditCsv, listAudit, PAGE_SIZE } from "@/lib/audit-view";
import { createPrismaClient } from "@/lib/db";
import type { Actor } from "@/lib/pickups";
import { makeOrganisation, makeUser } from "./helpers/factory";

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("audit log viewer (AH-19)", () => {
  let db: PrismaClient;
  let orgId: string;
  const actors = {} as Record<Role, Actor>;
  let other: Actor;

  const log = (actor: Actor, action: string, createdAt: Date, after: object = {}) =>
    db.auditLog.create({ data: { userId: actor.userId, action, entity: "Household", entityId: `h-${action}`, after, createdAt } });

  beforeAll(async () => {
    db = createPrismaClient(TEST_DB);
    orgId = (await makeOrganisation(db)).id;
    for (const role of ["ADMIN", "MANAGER", "COORDINATOR", "VOLUNTEER"] as const) {
      actors[role] = { userId: (await makeUser(db, orgId, role)).id, role, organisationId: orgId };
    }
    const otherOrg = (await makeOrganisation(db)).id;
    other = { userId: (await makeUser(db, otherOrg, "ADMIN")).id, role: "ADMIN", organisationId: otherOrg };

    // 13 Dec 2026, Beirut is UTC+2: 21:59 UTC is still the 13th there, 22:30 UTC is the 14th.
    await log(actors.VOLUNTEER, "HOUSEHOLD_CREATED", new Date("2026-12-13T21:59:00Z"), { code: "AL-AAAAAA" });
    await log(actors.COORDINATOR, "DUPLICATE_MERGED", new Date("2026-12-13T22:30:00Z"), { survivorId: "x" });
    await log(actors.COORDINATOR, "PICKUP_VOIDED", new Date("2026-12-10T09:00:00Z"));
    await log(other, "HOUSEHOLD_CREATED", new Date("2026-12-13T10:00:00Z"));
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("is readable by admins, managers and coordinators, not volunteers", async () => {
    for (const role of ["ADMIN", "MANAGER", "COORDINATOR"] as const) expect((await listAudit(db, actors[role])).status).toBe(200);
    expect(await listAudit(db, actors.VOLUNTEER)).toEqual({ status: 403, error: "forbidden" });
  });

  it("shows only this organisation's entries, newest first, with readable labels", async () => {
    const r = await listAudit(db, actors.COORDINATOR);
    if (r.status !== 200) throw new Error();
    expect(r.entries.map((e) => e.action)).toEqual(["DUPLICATE_MERGED", "HOUSEHOLD_CREATED", "PICKUP_VOIDED"]);
    expect(r.entries[0]).toMatchObject({ label: "Households merged", role: "COORDINATOR" });
    expect(r.users.map((u) => u.id)).not.toContain(other.userId);
  });

  it("filters by action and by user", async () => {
    const byAction = await listAudit(db, actors.ADMIN, { action: "PICKUP_VOIDED" });
    const byUser = await listAudit(db, actors.ADMIN, { userId: actors.VOLUNTEER.userId });
    if (byAction.status !== 200 || byUser.status !== 200) throw new Error();
    expect(byAction.entries.map((e) => e.action)).toEqual(["PICKUP_VOIDED"]);
    expect(byUser.entries.map((e) => e.action)).toEqual(["HOUSEHOLD_CREATED"]);
  });

  it("filters by Beirut calendar day", async () => {
    const day13 = await listAudit(db, actors.ADMIN, { from: "2026-12-13", to: "2026-12-13" });
    const day14 = await listAudit(db, actors.ADMIN, { from: "2026-12-14", to: "2026-12-14" });
    if (day13.status !== 200 || day14.status !== 200) throw new Error();
    expect(day13.entries.map((e) => e.action)).toEqual(["HOUSEHOLD_CREATED"]);
    expect(day14.entries.map((e) => e.action)).toEqual(["DUPLICATE_MERGED"]);
  });

  it("ignores filters that aren't valid", async () => {
    const r = await listAudit(db, actors.ADMIN, { action: "DROP TABLE", from: "yesterday" });
    if (r.status !== 200) throw new Error();
    expect(r.total).toBe(3);
  });

  it("pages through long logs", async () => {
    const org = (await makeOrganisation(db)).id;
    const admin: Actor = { userId: (await makeUser(db, org, "ADMIN")).id, role: "ADMIN", organisationId: org };
    await db.auditLog.createMany({
      data: Array.from({ length: PAGE_SIZE + 5 }, (_, i) => ({ userId: admin.userId, action: "PICKUP_RECORDED", entity: "Pickup", entityId: `p${i}`, createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)) })),
    });
    const p1 = await listAudit(db, admin, { page: 1 });
    const p2 = await listAudit(db, admin, { page: 2 });
    if (p1.status !== 200 || p2.status !== 200) throw new Error();
    expect([p1.entries.length, p2.entries.length, p1.pages]).toEqual([PAGE_SIZE, 5, 2]);
    expect(new Set([...p1.entries, ...p2.entries].map((e) => e.entityId)).size).toBe(PAGE_SIZE + 5);
  });

  describe("CSV export", () => {
    it("is for admins only", async () => {
      for (const role of ["MANAGER", "COORDINATOR", "VOLUNTEER"] as const) {
        expect(await exportAuditCsv(db, actors[role])).toEqual({ status: 403, error: "forbidden" });
      }
      const r = await listAudit(db, actors.COORDINATOR);
      expect(r.status === 200 && r.canExport).toBe(false);
    });

    it("exports this organisation's entries with the filters applied", async () => {
      const r = await exportAuditCsv(db, actors.ADMIN, { action: "HOUSEHOLD_CREATED" });
      if (r.status !== 200) throw new Error();
      const lines = r.csv.trim().split("\r\n");
      expect(lines[0]).toBe("time,user,role,action,entity,entity_id,before,after");
      expect(lines).toHaveLength(2);
      expect(lines[1]).toContain('"HOUSEHOLD_CREATED"');
      expect(lines[1]).toContain("AL-AAAAAA");
    });

    it("can't be used to run spreadsheet formulas", async () => {
      const org = (await makeOrganisation(db)).id;
      const admin: Actor = { userId: (await makeUser(db, org, "ADMIN")).id, role: "ADMIN", organisationId: org };
      await db.user.update({ where: { id: admin.userId }, data: { name: '=HYPERLINK("http://evil")' } });
      await log(admin, "USER_CREATED", new Date());
      const r = await exportAuditCsv(db, admin);
      if (r.status !== 200) throw new Error();
      expect(r.csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    });

    it("also guards cells that start with a tab or carriage return", async () => {
      const org = (await makeOrganisation(db)).id;
      const admin: Actor = { userId: (await makeUser(db, org, "ADMIN")).id, role: "ADMIN", organisationId: org };
      await db.user.update({ where: { id: admin.userId }, data: { name: "\t=1+1" } });
      await log(admin, "USER_CREATED", new Date());
      const r = await exportAuditCsv(db, admin);
      if (r.status !== 200) throw new Error();
      expect(r.csv).toContain(`"'\t=1+1"`);
    });
  });
});
