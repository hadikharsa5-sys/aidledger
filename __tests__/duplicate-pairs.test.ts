// MH-08: checks on the labelled duplicate pairs. No database needed.
import { describe, expect, it } from "vitest";
import labelFile from "@/prisma/seed-data/duplicate-labels.json";
import {
  buildLabelFile,
  generateDuplicatePairs,
  PAIRS_PER_TYPE,
  VARIATION_TYPES,
} from "@/prisma/seed-data/duplicates";
import { generateHouseholds } from "@/prisma/seed-data/households";

const households = generateHouseholds();
const pairs = generateDuplicatePairs(households);
const isArabic = (s: string) => /[؀-ۿ]/.test(s);

describe("labelled duplicate pairs (MH-08)", () => {
  it(`creates 50 pairs, exactly ${PAIRS_PER_TYPE} of each variation type`, () => {
    expect(pairs).toHaveLength(50);
    for (const type of VARIATION_TYPES) {
      expect(pairs.filter((p) => p.type === type)).toHaveLength(PAIRS_PER_TYPE);
    }
  });

  it("uses each original once and gives every duplicate a new card code", () => {
    expect(new Set(pairs.map((p) => p.original.code)).size).toBe(50);
    const baseCodes = new Set(households.map((h) => h.code));
    const dupCodes = pairs.map((p) => p.duplicate.code);
    expect(new Set(dupCodes).size).toBe(50);
    for (const code of dupCodes) expect(baseCodes.has(code)).toBe(false);
  });

  it("does not change the 500 base households", () => {
    // Generating the duplicates must not modify the households it is given.
    const base = generateHouseholds();
    const before = structuredClone(base);
    generateDuplicatePairs(base);
    expect(base).toEqual(before);

    // Checked against the committed label file, not against the generator itself:
    // still 500 households, and every labelled original is still there unchanged.
    expect(base).toHaveLength(labelFile.households);
    const byCode = new Map(base.map((h) => [h.code, h]));
    for (const { pair, original } of labelFile.pairs) {
      const h = byCode.get(original.code);
      expect(h, `${pair} original ${original.code}`).toBeDefined();
      expect({ code: h!.code, headName: h!.headName, phone: h!.phone, area: h!.area }).toEqual({
        code: original.code,
        headName: original.headName,
        phone: original.phone,
        area: original.area,
      });
    }
  });

  it("is deterministic", () => {
    const again = generateDuplicatePairs(generateHouseholds());
    expect(again.map((p) => [p.id, p.original.code, p.duplicate.code])).toEqual(
      pairs.map((p) => [p.id, p.original.code, p.duplicate.code])
    );
  });

  it("changes each duplicate in the way its label says", () => {
    for (const { type, original: o, duplicate: d } of pairs) {
      switch (type) {
        case "spelling":
          expect(d.headName).not.toBe(o.headName);
          expect(isArabic(d.headName)).toBe(false);
          expect(isArabic(o.headName)).toBe(false);
          expect(d.phoneNormalized).toBe(o.phoneNormalized);
          break;
        case "script":
          expect(isArabic(d.headName)).toBe(!isArabic(o.headName));
          expect(d.phoneNormalized).toBe(o.phoneNormalized);
          break;
        case "swapped": {
          expect(d.headName).not.toBe(o.headName);
          expect([...d.headName.split(" ")].sort()).toEqual([...o.headName.split(" ")].sort());
          expect(d.phoneNormalized).toBe(o.phoneNormalized);
          break;
        }
        case "phone":
          expect(d.headName).toBe(o.headName);
          expect(d.phoneNormalized).not.toBeNull();
          expect(d.phoneNormalized).not.toBe(o.phoneNormalized);
          break;
        case "head": {
          const spouse = o.members.find((m) => m.relation === "spouse")!;
          expect(d.headName).toBe(spouse.name);
          expect(d.members[0]).toMatchObject({ name: spouse.name, relation: "head" });
          expect(d.members).toContainEqual(expect.objectContaining({ name: o.headName, relation: "spouse" }));
          expect(d.phoneNormalized).toBe(o.phoneNormalized);
          break;
        }
      }
      expect(d.area).toBe(o.area);
      expect(d.createdAt.getTime()).toBeGreaterThan(o.createdAt.getTime());
    }
  });

  it("only looks like its own original, never like another household", () => {
    const byName = new Map(households.map((h) => [h.headNameNormalized, h.code]));
    const byPhone = new Map(households.flatMap((h) => (h.phoneNormalized ? [[h.phoneNormalized, h.code] as const] : [])));
    for (const { original, duplicate } of pairs) {
      const nameOwner = byName.get(duplicate.headNameNormalized);
      if (nameOwner) expect(nameOwner).toBe(original.code);
      const phoneOwner = duplicate.phoneNormalized ? byPhone.get(duplicate.phoneNormalized) : undefined;
      if (phoneOwner) expect(phoneOwner).toBe(original.code);
    }
  });

  it("matches the committed label file (run `npm run db:labels` if this fails)", () => {
    expect(JSON.parse(JSON.stringify(buildLabelFile(pairs, households.length)))).toEqual(labelFile);
  });
});
