// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { PrismaClient, Role } from "@/generated/prisma/client";
import { CURRENT_CONSENT_VERSION } from "@/lib/consent";
import { createPrismaClient } from "@/lib/db";
import { mergeCandidate } from "@/lib/duplicate-review";
import { scanOrganisation } from "@/lib/duplicates";
import { registerHousehold, type RegistrationInput } from "@/lib/households";
import { can } from "@/lib/permissions";
import type { Actor } from "@/lib/pickups";
import { makeOrganisation, makeUser } from "./helpers/factory";

// S5 (AH-16): no automatic merge. Duplicates are only ever flagged; a merge
// happens only when a manager or coordinator chooses it, and every merge has
// that approver in the audit log.

const TEST_DB = process.env.TEST_DATABASE_URL;
const ROOT = path.resolve(__dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}
const appCode = [...sourceFiles(path.join(ROOT, "lib")), ...sourceFiles(path.join(ROOT, "app"))];
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");

describe("S5 in the code", () => {
  it("only the reviewed merge sets a household to MERGED", () => {
    const settingMerged = appCode.filter((f) => /household\.(update|updateMany|upsert|create)\([^)]*status:\s*"MERGED"/.test(readFileSync(f, "utf8")));
    expect(settingMerged.map(rel)).toEqual(["lib/duplicate-review.ts"]);
  });

  it("only the reviewed merge marks a candidate MERGED", () => {
    const files = appCode.filter((f) => /duplicateCandidate\.update\w*\([\s\S]{0,200}status:\s*"MERGED"/.test(readFileSync(f, "utf8")));
    expect(files.map(rel)).toEqual(["lib/duplicate-review.ts"]);
  });

  it("the merge starts with a duplicate.review permission check", () => {
    const src = readFileSync(path.join(ROOT, "lib/duplicate-review.ts"), "utf8");
    const body = src.slice(src.indexOf("export async function mergeCandidate"));
    expect(body.slice(0, body.indexOf("db.$transaction"))).toContain('authorize(actor, "duplicate.review")');
  });

  it("detection and registration never call the merge", () => {
    for (const f of ["lib/duplicates.ts", "lib/households.ts", "app/households/actions.ts"]) {
      expect(readFileSync(path.join(ROOT, f), "utf8")).not.toMatch(/mergeCandidate|status:\s*"MERGED"/);
    }
  });
});

describe.skipIf(!TEST_DB)("S5 against Postgres", () => {
  let db: PrismaClient;
  let orgId: string;
  const actors = {} as Record<Role, Actor>;

  beforeAll(async () => {
    db = createPrismaClient(TEST_DB);
    orgId = (await makeOrganisation(db)).id;
    for (const role of ["ADMIN", "MANAGER", "COORDINATOR", "VOLUNTEER"] as const) {
      actors[role] = { userId: (await makeUser(db, orgId, role)).id, role, organisationId: orgId };
    }
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  const register = async (o: Partial<RegistrationInput>) => {
    const r = await registerHousehold(db, actors.VOLUNTEER, {
      headName: "Rami Hamoud",
      phone: "03 412 587",
      area: "Saida",
      head: { sex: "MALE", ageBand: "AGE_40_59" },
      members: [],
      consent: { given: true, textVersion: CURRENT_CONSENT_VERSION },
      ...o,
    });
    if (r.status !== 201) throw new Error("not registered");
    return r;
  };

  it("registering and scanning obvious duplicates flags them but merges nothing", async () => {
    for (let i = 0; i < 4; i++) await register({});
    await scanOrganisation(db, orgId);
    expect(await db.duplicateCandidate.count({ where: { householdA: { organisationId: orgId } } })).toBeGreaterThan(0);
    expect(await db.duplicateCandidate.count({ where: { householdA: { organisationId: orgId }, status: { not: "OPEN" } } })).toBe(0);
    expect(await db.household.count({ where: { organisationId: orgId, status: { not: "ACTIVE" } } })).toBe(0);
  });

  it("a volunteer can't merge, and nothing changes when they try", async () => {
    const c = await db.duplicateCandidate.findFirstOrThrow({ where: { householdA: { organisationId: orgId }, status: "OPEN" } });
    expect(await mergeCandidate(db, actors.VOLUNTEER, c.id, c.householdAId)).toEqual({ status: 403, error: "forbidden" });
    expect((await db.duplicateCandidate.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("OPEN");
  });

  it("every merge has an approver with review rights in the audit log", async () => {
    const open = await db.duplicateCandidate.findMany({ where: { householdA: { organisationId: orgId, status: "ACTIVE" }, householdB: { status: "ACTIVE" }, status: "OPEN" } });
    let merged = 0;
    for (const [i, c] of open.entries()) {
      const approver = [actors.ADMIN, actors.MANAGER, actors.COORDINATOR][i % 3];
      if ((await mergeCandidate(db, approver, c.id, c.householdAId)).status === 200) merged++;
    }
    expect(merged).toBeGreaterThan(0);

    const mergedHouseholds = await db.household.findMany({ where: { organisationId: orgId, status: "MERGED" } });
    expect(mergedHouseholds).toHaveLength(merged);
    for (const h of mergedHouseholds) {
      const audit = await db.auditLog.findFirst({
        where: { action: "DUPLICATE_MERGED", after: { path: ["mergedId"], equals: h.id } },
        include: { user: { select: { role: true, organisationId: true } } },
      });
      expect(audit, `no audit row for merged household ${h.id}`).not.toBeNull();
      expect(can(audit!.user.role, "duplicate.review")).toBe(true);
      expect(audit!.user.organisationId).toBe(orgId);
    }
  });
});
