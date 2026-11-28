// Labelled duplicate pairs (MH-08). Pure functions, no database access.
//
// Each pair is one of the 500 seeded households (the original) plus a second
// registration of the same family (the duplicate), changed in one known way.
// The pairs are the ground truth for S1: the duplicate detection (AH-12)
// should flag every pair, and the S1 script (MH-10) measures how many it does.
//
// Like the households, the pairs are deterministic, so the label file
// (duplicate-labels.json) always matches what the seed puts in the database.

import { normalizeName, normalizePhone } from "../../lib/normalize";
import {
  chance,
  createRng,
  DEFAULT_SEED,
  formatPhone,
  int,
  makeCode,
  pick,
  type Rng,
  seedHouseholdId,
  type SeedHousehold,
  type SeedMember,
} from "./households";
import { MOBILE_PREFIXES, type NameEntry } from "./names";

export const VARIATION_TYPES = ["spelling", "script", "swapped", "phone", "head"] as const;
export type VariationType = (typeof VARIATION_TYPES)[number];

export const VARIATION_DESCRIPTIONS: Record<VariationType, string> = {
  spelling: "Same person, another Latin spelling of the first and/or family name",
  script: "Same person, registered in the other script (Arabic vs Latin)",
  swapped: "Same person, family name typed before the first name",
  phone: "Same person and spelling, but a different phone number",
  head: "Same household, registered with the spouse as head",
};

export const PAIRS_PER_TYPE = 10; // 5 types x 10 = 50 pairs; the ticket asks for at least 5 per type

// Its own random stream, so adding pairs never changes the 500 base households.
export const DUPLICATE_SEED = DEFAULT_SEED + 8;

export type DuplicatePair = {
  id: string; // D01 ... D50
  type: VariationType;
  original: SeedHousehold;
  duplicate: SeedHousehold;
};

const DAY_MS = 24 * 60 * 60 * 1000;

// --- Small helpers ------------------------------------------------------------

function shuffle<T>(rng: Rng, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Splits a seeded head name back into the first-name and family-name parts as
// they were typed. Family names can contain spaces ("El Masri").
function splitHeadName(h: SeedHousehold): { first: string; family: string } {
  if (h.script === "ar") return { first: h.headFirst.ar, family: h.headFamily.ar };
  const first = h.headFirst.latin.find((s) => h.headName.startsWith(`${s} `));
  if (!first) throw new Error(`cannot split head name "${h.headName}"`);
  return { first, family: h.headName.slice(first.length + 1) };
}

function otherSpelling(rng: Rng, entry: NameEntry, current: string): string {
  const others = entry.latin.filter((s) => s !== current);
  return others.length ? pick(rng, others) : current;
}

// Same number, typed another way ("03 123 456" vs "+961 3 123456").
function retypePhone(rng: Rng, normalized: string | null): string | null {
  if (!normalized) return null;
  const digits = normalized.slice(4); // drop "+961"
  const [prefix, rest] = digits.length === 7 ? [`0${digits[0]}`, digits.slice(1)] : [digits.slice(0, 2), digits.slice(2)];
  return formatPhone(rng, prefix, rest);
}

function withHead(members: SeedMember[], headName: string): SeedMember[] {
  return members.map((m) => (m.relation === "head" ? { ...m, name: headName } : { ...m }));
}

// --- Which households can carry which variation ----------------------------

function isEligible(type: VariationType, h: SeedHousehold): boolean {
  switch (type) {
    case "spelling":
      return h.script === "latin" && (h.headFirst.latin.length > 1 || h.headFamily.latin.length > 1);
    case "phone":
      return h.phoneNormalized !== null;
    case "head":
      return h.members.some((m) => m.relation === "spouse");
    default:
      return true;
  }
}

// --- Building one duplicate ---------------------------------------------------

type Change = Pick<SeedHousehold, "headName" | "script" | "members" | "phone" | "phoneNormalized">;

function applyVariation(rng: Rng, type: VariationType, h: SeedHousehold, newPhone: () => string): Change {
  const same = { script: h.script, phone: retypePhone(rng, h.phoneNormalized), phoneNormalized: h.phoneNormalized };

  switch (type) {
    case "spelling": {
      const { first, family } = splitHeadName(h);
      const canFirst = h.headFirst.latin.length > 1;
      const canFamily = h.headFamily.latin.length > 1;
      const changeFirst = canFirst && (!canFamily || chance(rng, 0.6));
      const changeFamily = canFamily && (!changeFirst || chance(rng, 0.3));
      const headName = `${changeFirst ? otherSpelling(rng, h.headFirst, first) : first} ${
        changeFamily ? otherSpelling(rng, h.headFamily, family) : family
      }`;
      return { ...same, headName, members: withHead(h.members, headName) };
    }
    case "script": {
      const toArabic = h.script === "latin";
      const headName = toArabic
        ? `${h.headFirst.ar} ${h.headFamily.ar}`
        : `${pick(rng, h.headFirst.latin)} ${pick(rng, h.headFamily.latin)}`;
      return { ...same, script: toArabic ? "ar" : "latin", headName, members: withHead(h.members, headName) };
    }
    case "swapped": {
      const { first, family } = splitHeadName(h);
      const headName = `${family} ${first}`;
      return { ...same, headName, members: withHead(h.members, headName) };
    }
    case "phone": {
      const normalized = newPhone();
      const digits = normalized.slice(4);
      const [prefix, rest] = digits.length === 7 ? [`0${digits[0]}`, digits.slice(1)] : [digits.slice(0, 2), digits.slice(2)];
      return {
        script: h.script,
        headName: h.headName,
        members: h.members.map((m) => ({ ...m })),
        phone: formatPhone(rng, prefix, rest),
        phoneNormalized: normalized,
      };
    }
    case "head": {
      // The spouse comes to register the same family: roles swap.
      const spouse = h.members.find((m) => m.relation === "spouse")!;
      const members: SeedMember[] = h.members.map((m) =>
        m.relation === "head" ? { ...m, relation: "spouse" } : m.relation === "spouse" ? { ...m, relation: "head" } : { ...m }
      );
      members.sort((a, b) => Number(b.relation === "head") - Number(a.relation === "head"));
      return { ...same, headName: spouse.name, members };
    }
  }
}

// --- The generator ----------------------------------------------------------

export type DuplicateOptions = { perType?: number; seed?: number };

export function generateDuplicatePairs(
  households: SeedHousehold[],
  { perType = PAIRS_PER_TYPE, seed = DUPLICATE_SEED }: DuplicateOptions = {}
): DuplicatePair[] {
  const rng = createRng(seed);
  const usedOriginals = new Set<string>();
  const usedCodes = new Set(households.map((h) => h.code));
  const usedPhones = new Set(households.flatMap((h) => (h.phoneNormalized ? [h.phoneNormalized] : [])));
  // Normalised head name -> code, to make sure a duplicate only looks like its own original.
  const nameOwner = new Map(households.map((h) => [h.headNameNormalized, h.code]));

  const newPhone = () => {
    let n: string;
    do n = normalizePhone(pick(rng, MOBILE_PREFIXES) + String(int(rng, 100000, 999999)))!;
    while (usedPhones.has(n));
    usedPhones.add(n);
    return n;
  };

  const pairs: DuplicatePair[] = [];
  for (const type of VARIATION_TYPES) {
    let made = 0;
    for (const original of shuffle(rng, households.filter((h) => isEligible(type, h)))) {
      if (made === perType) break;
      if (usedOriginals.has(original.code)) continue;

      const change = applyVariation(rng, type, original, newPhone);
      const headNameNormalized = normalizeName(change.headName);
      // Skip if the new name belongs to ANOTHER household (e.g. a spouse who
      // shares a name with some other head): that would be a second, unlabelled pair.
      const owner = nameOwner.get(headNameNormalized);
      if (owner && owner !== original.code) continue;

      let code: string;
      do code = makeCode(rng);
      while (usedCodes.has(code));
      usedCodes.add(code);
      usedOriginals.add(original.code);

      pairs.push({
        id: "", // numbered below
        type,
        original,
        duplicate: {
          ...original,
          ...change,
          code,
          headNameNormalized,
          address: chance(rng, 0.5) ? original.address : null, // often left out the second time
          createdAt: new Date(original.createdAt.getTime() + int(rng, 1, 40) * DAY_MS),
        },
      });
      made++;
    }
    if (made < perType) throw new Error(`only ${made} households can carry a "${type}" duplicate`);
  }

  return pairs.map((p, i) => ({ ...p, id: `D${String(i + 1).padStart(2, "0")}` }));
}

// --- The label file -----------------------------------------------------------

export type LabelSide = { id: string; code: string; headName: string; phone: string | null; area: string };
export type DuplicateLabel = { pair: string; type: VariationType; original: LabelSide; duplicate: LabelSide };
export type DuplicateLabelFile = {
  _about: string;
  householdSeed: number;
  duplicateSeed: number;
  households: number;
  types: Record<VariationType, string>;
  pairs: DuplicateLabel[];
};

const side = (h: SeedHousehold): LabelSide => ({
  id: seedHouseholdId(h.code),
  code: h.code,
  headName: h.headName,
  phone: h.phone,
  area: h.area,
});

export function buildLabelFile(pairs: DuplicatePair[], households: number): DuplicateLabelFile {
  return {
    _about:
      "MH-08 ground truth: every pair is the same family registered twice. Generated by `npm run db:labels`; " +
      "do not edit by hand. Fictional data only.",
    householdSeed: DEFAULT_SEED,
    duplicateSeed: DUPLICATE_SEED,
    households,
    types: VARIATION_DESCRIPTIONS,
    pairs: pairs.map((p) => ({ pair: p.id, type: p.type, original: side(p.original), duplicate: side(p.duplicate) })),
  };
}
