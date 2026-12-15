import { describe, expect, it } from "vitest";
import { applyDictionary, buildLookup, normalizeName } from "@/lib/normalize";
import variants from "@/lib/normalize/name-variants.json";
import { FAMILY_NAMES, FEMALE_FIRST_NAMES, MALE_FIRST_NAMES } from "@/prisma/seed-data/names";

describe("Spelling dictionary", () => {
  it.each(["mohammad", "mohamad", "mhmd", "muhammad", "mohammed", "mohamed"])("%s -> mohammad", (v) => {
    expect(applyDictionary(v)).toBe("mohammad");
  });

  it("replaces each word on its own", () => {
    expect(applyDictionary("mhmd hasan")).toBe("mohammad hassan");
  });

  it("leaves unknown words unchanged", () => {
    expect(applyDictionary("zzz")).toBe("zzz");
  });

  it("can be extended with new data, no code change needed", () => {
    const lookup = buildLookup({ nadim: ["nadeem", "nadime"] });
    expect(applyDictionary("nadeem", lookup)).toBe("nadim");
  });
});

describe("Dictionary data file (name-variants.json)", () => {
  const entries = Object.entries(variants).filter(([key]) => !key.startsWith("_"));

  it("has only lower-case, single-word spellings", () => {
    for (const [canonical, list] of entries) {
      for (const word of [canonical, ...(list as string[])]) {
        expect(word).toBe(word.toLowerCase());
        expect(word).not.toContain(" ");
      }
    }
  });

  it("never lists one spelling under two names", () => {
    const owner = new Map<string, string>();
    for (const [canonical, list] of entries) {
      for (const word of [canonical, ...(list as string[])]) {
        const previous = owner.get(word);
        expect(previous === undefined || previous === canonical, `"${word}" is under "${previous}" and "${canonical}"`).toBe(
          true,
        );
        owner.set(word, canonical);
      }
    }
  });
});

describe("normalizeName: full pipeline", () => {
  it("matches the spellings named in the ticket", () => {
    const expected = normalizeName("Mohammad");
    for (const typed of ["Mohamad", "Mhmd", "Muhammad", "  MOHAMMAD "]) {
      expect(normalizeName(typed)).toBe(expected);
    }
  });

  it("matches Latin spellings of the same full name", () => {
    expect(normalizeName("  MHMD  Hasan ")).toBe(normalizeName("Mohammad Hassan"));
    expect(normalizeName("Fatme El-Masri")).toBe(normalizeName("Fatima Masri"));
    expect(normalizeName("Moustafa Al Halabi")).toBe(normalizeName("Mustafa El Halabi"));
  });

  it("matches Arabic spellings of the same full name", () => {
    expect(normalizeName("مُحَمَّد فَاطِمَة")).toBe(normalizeName("محمد فاطمه"));
    expect(normalizeName("أَحْمَـد عيسى")).toBe(normalizeName("احمد عيسي"));
  });

  it("ignores accents and the Arabic article", () => {
    expect(normalizeName("Élie Hélou")).toBe(normalizeName("Elie Helou"));
    expect(normalizeName("مُحَمَّد المصري")).toBe(normalizeName("محمد مصري"));
  });

  it("keeps different people different", () => {
    expect(normalizeName("Ali Haddad")).not.toBe(normalizeName("Hassan Haddad"));
    expect(normalizeName("Hajar Khoury")).not.toBe(normalizeName("Hajjar Khoury"));
  });

  it("matches the Arabic and Latin spelling of the same name (AH-17)", () => {
    expect(normalizeName("محمد حداد")).toBe(normalizeName("Mhmd Haddad"));
    expect(normalizeName("فاطمة المصري")).toBe(normalizeName("Fatme El Masri"));
    expect(normalizeName("حيدر موسى")).toBe(normalizeName("Haidar Moussa"));
    expect(normalizeName("يوسف عيسى")).toBe(normalizeName("Youssef Eissa"));
  });

  // Only the main Latin spelling: some extra spellings are also other names
  // (Hajar is a first name, حجار is Hajjar), and those must stay apart.
  it("knows the Arabic spelling of every name in the seed lists (AH-17)", () => {
    const missing = [...MALE_FIRST_NAMES, ...FEMALE_FIRST_NAMES, ...FAMILY_NAMES]
      .filter((n) => normalizeName(n.latin[0]) !== normalizeName(n.ar))
      .map((n) => `${n.ar} / ${n.latin.join(", ")}`);
    expect(missing).toEqual([]);
  });

  it("keeps different Arabic names different", () => {
    expect(normalizeName("علي حداد")).not.toBe(normalizeName("حسن حداد"));
    expect(normalizeName("محمد")).not.toBe(normalizeName("Ahmad"));
  });

  it("is idempotent", () => {
    const once = normalizeName("Mhmd El-Masri");
    expect(normalizeName(once)).toBe(once);
  });
});
