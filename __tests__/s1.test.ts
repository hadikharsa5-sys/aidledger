// @vitest-environment node
// MH-10: S1 measurement (recall and false flags).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db";
import { formatS1Report, loadCandidates, measureS1, type Candidate, type LabelledPair } from "@/lib/s1";
import labelFile from "@/prisma/seed-data/duplicate-labels.json";
import { makeHousehold, makeOrganisation, makeUser } from "./helpers/factory";

const TEST_DB = process.env.TEST_DATABASE_URL;

const label = (pair: string, type: string, a: string, b: string): LabelledPair => ({
  pair,
  type,
  original: { id: a },
  duplicate: { id: b },
});
const flag = (a: string, b: string, score = 0.9, status = "OPEN"): Candidate => ({
  householdAId: a,
  householdBId: b,
  score,
  status,
});

const labels = [
  label("D01", "spelling", "a1", "b1"),
  label("D02", "spelling", "a2", "b2"),
  label("D03", "script", "a3", "b3"),
  label("D04", "script", "a4", "b4"),
];

describe("measureS1", () => {
  it("computes recall, the missed pairs and the breakdown by type", () => {
    const r = measureS1(labels, [flag("a1", "b1"), flag("a3", "b3"), flag("a4", "b4")]);
    expect(r.found).toBe(3);
    expect(r.recall).toBe(0.75);
    expect(r.meetsTarget).toBe(false);
    expect(r.missed.map((m) => m.pair)).toEqual(["D02"]);
    expect(r.byType).toEqual([
      { type: "spelling", labelled: 2, found: 1 },
      { type: "script", labelled: 2, found: 2 },
    ]);
  });

  it("counts a pair flagged in either order, with any review status", () => {
    const r = measureS1(labels, [
      flag("b1", "a1", 0.8, "DISMISSED"),
      flag("a2", "b2", 0.7, "MERGED"),
      flag("b3", "a3"),
      flag("a4", "b4"),
    ]);
    expect(r.found).toBe(4);
    expect(r.recall).toBe(1);
    expect(r.meetsTarget).toBe(true);
  });

  it("counts flagged pairs that are not labelled as false flags, once each", () => {
    const r = measureS1(labels, [flag("a1", "b1"), flag("a1", "a2", 0.6), flag("a2", "a1", 0.65), flag("x", "y")]);
    expect(r.falseFlags).toHaveLength(2);
    expect(r.falseFlags.find((c) => c.householdAId === "a2")?.score).toBe(0.65); // highest score kept
    expect(r.candidates).toBe(3);
  });

  it("meets the target at exactly 90%", () => {
    const ten = Array.from({ length: 10 }, (_, i) => label(`D${i}`, "spelling", `o${i}`, `d${i}`));
    const r = measureS1(ten, ten.slice(0, 9).map((l) => flag(l.original.id, l.duplicate.id)));
    expect(r.recall).toBe(0.9);
    expect(r.meetsTarget).toBe(true);
  });

  it("gives 0% recall when nothing has been flagged yet", () => {
    const r = measureS1(labels, []);
    expect(r.recall).toBe(0);
    expect(r.falseFlags).toEqual([]);
  });

  it("rejects an empty label file", () => {
    expect(() => measureS1([], [])).toThrow(/no pairs/);
  });

  it("works on the real MH-08 label file", () => {
    const all = labelFile.pairs.map((p) => flag(p.original.id, p.duplicate.id));
    const r = measureS1(labelFile.pairs, all);
    expect(r.labelled).toBe(50);
    expect(r.recall).toBe(1);
    expect(r.byType.map((t) => t.type)).toEqual(["spelling", "script", "swapped", "phone", "head"]);
  });
});

describe("formatS1Report", () => {
  it("shows recall, the target, missed pairs and false flags by name", () => {
    const r = measureS1(labels, [flag("a1", "b1"), flag("a3", "b3"), flag("a4", "b4"), flag("x", "y", 0.55)]);
    const names = new Map([
      ["a2", "Ali Saad [AL-A2]"],
      ["b2", "Aly Saad [AL-B2]"],
      ["x", "Rana Zein [AL-X]"],
      ["y", "Rima Zein [AL-Y]"],
    ]);
    const md = formatS1Report(r, { date: new Date("2026-11-28T10:00:00Z"), organisation: "Demo NGO", names });
    expect(md).toContain("**3 / 4 = 75.0%**");
    expect(md).toContain("NOT MET");
    expect(md).toContain("- D02 (spelling): Ali Saad [AL-A2] / Aly Saad [AL-B2]");
    expect(md).toContain("- Rana Zein [AL-X] / Rima Zein [AL-Y] (score 0.55, OPEN)");
  });
});

describe.skipIf(!TEST_DB)("loadCandidates against Postgres", () => {
  let db: PrismaClient;

  beforeAll(() => {
    db = createPrismaClient(TEST_DB);
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("only returns candidates between households of the given organisation", async () => {
    const org = await makeOrganisation(db);
    const other = await makeOrganisation(db);
    const user = await makeUser(db, org.id, "VOLUNTEER");
    const otherUser = await makeUser(db, other.id, "VOLUNTEER");
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => makeHousehold(db, { organisationId: org.id, registeredById: user.id })));
    const z = await makeHousehold(db, { organisationId: other.id, registeredById: otherUser.id });

    await db.duplicateCandidate.createMany({
      data: [
        { householdAId: a.id, householdBId: b.id, score: 0.9, reasons: {} },
        { householdAId: c.id, householdBId: a.id, score: 0.7, reasons: {}, status: "DISMISSED" },
        { householdAId: c.id, householdBId: z.id, score: 0.8, reasons: {} }, // crosses organisations
      ],
    });

    const found = await loadCandidates(db, org.id);
    expect(found).toHaveLength(2);
    expect(found).toContainEqual({ householdAId: c.id, householdBId: a.id, score: 0.7, status: "DISMISSED" });
  });
});
