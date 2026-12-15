import {
  Prisma,
  type AgeBand,
  type PrismaClient,
  type Sex,
  type VulnerabilityFlag,
} from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { detectDuplicates, findMatches } from "@/lib/duplicates";
import { CURRENT_CONSENT_VERSION } from "@/lib/consent";
import { generateHouseholdCode } from "@/lib/household-code";
import { normalizeName, normalizePhone } from "@/lib/normalize";
import { authorize, can } from "@/lib/permissions";
import type { Actor } from "@/lib/pickups";
import { hideRestrictedFields } from "@/lib/visibility";

export const SEX_VALUES = ["MALE", "FEMALE"] as const satisfies readonly Sex[];
export const AGE_BAND_VALUES = ["AGE_0_4", "AGE_5_17", "AGE_18_39", "AGE_40_59", "AGE_60_PLUS"] as const satisfies readonly AgeBand[];
export const FLAG_VALUES = [
  "ELDERLY",
  "DISABILITY",
  "SINGLE_PARENT",
  "CHRONIC_ILLNESS",
  "DISPLACED",
  "LARGE_FAMILY",
  "OTHER",
] as const satisfies readonly VulnerabilityFlag[];
export const MEMBER_RELATIONS = ["spouse", "child", "parent", "sibling", "other"] as const;

export const MAX_FLAGS = 3;
export const MAX_MEMBERS = 30;

export type MemberInput = { name: string; relation: string; sex: string; ageBand: string };

export type RegistrationInput = {
  headName: string;
  phone?: string | null;
  area: string;
  address?: string | null;
  notes?: string | null;
  head: { sex: string; ageBand: string };
  members?: MemberInput[]; // everyone except the head of household
  flags?: string[];
  consent: { given: boolean; textVersion: string };
};

export type RegistrationField =
  | "headName"
  | "phone"
  | "area"
  | "address"
  | "notes"
  | "head"
  | "members"
  | "flags"
  | "consent";

export type RegistrationResult =
  | { status: 201; householdId: string; code: string; possibleDuplicates: number }
  | { status: 400; error: "invalid"; field: RegistrationField; message: string }
  | { status: 403; error: "forbidden" }
  | { status: 422; error: "consent_required" };

type ValidMember = { name: string; relation: string; sex: Sex; ageBand: AgeBand };

type Valid = {
  headName: string;
  headNameNormalized: string;
  phone: string | null;
  phoneNormalized: string | null;
  area: string;
  address: string | null;
  notes: string | null;
  members: ValidMember[];
  flags: VulnerabilityFlag[];
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const optional = (v: unknown) => text(v) || null;
const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

type Invalid = { ok: false; field: RegistrationField; message: string };
const invalid = (field: RegistrationField, message: string): Invalid => ({ ok: false, field, message });

export function validateRegistration(input: RegistrationInput): { ok: true; value: Valid } | Invalid {
  const headName = text(input?.headName);
  if (!headName || headName.length > 120) return invalid("headName", "Enter the head of household's name (up to 120 characters).");
  const headNameNormalized = normalizeName(headName);
  if (!headNameNormalized) return invalid("headName", "The name must contain letters.");

  const phone = optional(input.phone);
  const phoneNormalized = phone ? normalizePhone(phone) : null;
  if (phone && !phoneNormalized) return invalid("phone", "This doesn't look like a Lebanese phone number.");

  const area = text(input.area);
  if (!area || area.length > 80) return invalid("area", "Choose or type the area (up to 80 characters).");

  const address = optional(input.address);
  if (address && address.length > 200) return invalid("address", "The address can be up to 200 characters.");

  const notes = optional(input.notes);
  if (notes && notes.length > 500) return invalid("notes", "Notes can be up to 500 characters.");

  if (!isOneOf(SEX_VALUES, input.head?.sex) || !isOneOf(AGE_BAND_VALUES, input.head?.ageBand)) {
    return invalid("head", "Choose the head of household's sex and age band.");
  }
  const members: ValidMember[] = [{ name: headName, relation: "head", sex: input.head.sex, ageBand: input.head.ageBand }];

  const others = input.members ?? [];
  if (!Array.isArray(others) || others.length + 1 > MAX_MEMBERS) return invalid("members", `A household can have up to ${MAX_MEMBERS} members.`);
  for (const [i, m] of others.entries()) {
    const name = text(m?.name);
    const n = i + 2;
    if (!name || name.length > 120) return invalid("members", `Member ${n} needs a name (up to 120 characters).`);
    if (!isOneOf(MEMBER_RELATIONS, m.relation)) return invalid("members", `Choose how member ${n} is related to the head of household.`);
    if (!isOneOf(SEX_VALUES, m.sex)) return invalid("members", `Choose member ${n}'s sex.`);
    if (!isOneOf(AGE_BAND_VALUES, m.ageBand)) return invalid("members", `Choose member ${n}'s age band.`);
    members.push({ name, relation: m.relation, sex: m.sex, ageBand: m.ageBand });
  }

  const flagsIn = input.flags ?? [];
  if (!Array.isArray(flagsIn) || !flagsIn.every((f) => isOneOf(FLAG_VALUES, f))) return invalid("flags", "Unknown vulnerability flag.");
  const flags = [...new Set(flagsIn)] as VulnerabilityFlag[];
  if (flags.length > MAX_FLAGS) return invalid("flags", `Choose up to ${MAX_FLAGS} vulnerability flags.`);

  return {
    ok: true,
    value: { headName, headNameNormalized, phone, phoneNormalized, area, address, notes, members, flags },
  };
}

export function registrationInputFromForm(formData: FormData): RegistrationInput {
  const text = (name: string) => String(formData.get(name) ?? "");
  const all = (name: string) => formData.getAll(name).map(String);
  const names = all("memberName");
  const relations = all("memberRelation");
  const sexes = all("memberSex");
  const ages = all("memberAgeBand");
  const members: MemberInput[] = names.map((name, i) => ({
    name,
    relation: relations[i] ?? "",
    sex: sexes[i] ?? "",
    ageBand: ages[i] ?? "",
  }));
  return {
    headName: text("headName"),
    phone: text("phone"),
    area: text("area"),
    address: text("address"),
    notes: text("notes"),
    head: { sex: text("headSex"), ageBand: text("headAgeBand") },
    members,
    flags: all("flags"),
    consent: { given: formData.get("consent") === "yes", textVersion: text("consentVersion") },
  };
}

// P2002 is Prisma's unique-constraint error. Which constraint failed is in
// meta.target with Prisma's own engine, and in driverAdapterError.cause.constraint
// with the pg adapter we use (by field list or by index name).
const CODE_UNIQUE_INDEX = "Household_code_key";

export function isCodeCollision(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") return false;
  const meta = (err.meta ?? {}) as {
    modelName?: string;
    target?: string[] | string;
    driverAdapterError?: { cause?: { constraint?: { fields?: string[]; index?: string } } };
  };
  if (meta.modelName && meta.modelName !== "Household") return false;
  const target = meta.target;
  if (Array.isArray(target) ? target.includes("code") : target === CODE_UNIQUE_INDEX) return true;
  const constraint = meta.driverAdapterError?.cause?.constraint;
  return Boolean(constraint?.fields?.includes("code") || constraint?.index === CODE_UNIQUE_INDEX);
}

/**
 * AH-09 + AH-10: save a household with its members and consent.
 *
 * Consent is checked here, not only in the form, so no code path can save a
 * household without it. The household, its consent record and the audit row
 * are written in one transaction: either all of them exist or none do.
 */
export async function registerHousehold(
  db: PrismaClient,
  actor: Actor,
  input: RegistrationInput,
  opts: { makeCode?: () => string } = {}
): Promise<RegistrationResult> {
  const denied = authorize(actor, "household.register");
  if (denied) return denied;

  if (input?.consent?.given !== true || input.consent.textVersion !== CURRENT_CONSENT_VERSION) {
    return { status: 422, error: "consent_required" };
  }

  const v = validateRegistration(input);
  if (!v.ok) return { status: 400, error: "invalid", field: v.field, message: v.message };
  const h = v.value;
  const makeCode = opts.makeCode ?? (() => generateHouseholdCode());

  // A new random code clashes with an existing one about once in a billion
  // tries; the unique constraint catches it and we pick another.
  for (let attempt = 1; ; attempt++) {
    const code = makeCode();
    try {
      const household = await db.$transaction(async (tx) => {
        const created = await tx.household.create({
          data: {
            organisationId: actor.organisationId,
            code,
            headName: h.headName,
            headNameNormalized: h.headNameNormalized,
            phone: h.phone,
            phoneNormalized: h.phoneNormalized,
            area: h.area,
            address: h.address,
            notes: h.notes,
            vulnerabilityFlags: h.flags,
            registeredById: actor.userId,
            members: { create: h.members },
            consents: { create: { textVersion: input.consent.textVersion, recordedById: actor.userId } },
          },
        });
        await writeAudit(tx, actor, {
          action: "HOUSEHOLD_CREATED",
          entity: "Household",
          entityId: created.id,
          after: { code, area: h.area, members: h.members.length, flags: h.flags, consentVersion: input.consent.textVersion },
        });
        return created;
      });
      // AH-12: look for duplicates once the household is saved. A failure here
      // must not undo the registration; the next scan will pick the pair up.
      let possibleDuplicates = 0;
      try {
        possibleDuplicates = (await detectDuplicates(db, household.id)).length;
      } catch (err) {
        console.error("duplicate detection failed for", household.id, err);
      }
      return { status: 201, householdId: household.id, code: household.code, possibleDuplicates };
    } catch (err) {
      if (attempt < 5 && isCodeCollision(err)) continue;
      throw err;
    }
  }
}

/** A likely duplicate as a volunteer may see it: name, area, when, and why (HK-16). */
export type DuplicateWarning = { headName: string; area: string; registeredAt: Date; reasons: string[] };

/**
 * AH-13: checks a household that is still being filled in against existing
 * ones, without saving anything. The volunteer sees a warning and can still
 * save; detection after saving then puts the pair in the review queue.
 */
export async function previewDuplicates(
  db: PrismaClient,
  actor: Actor,
  input: RegistrationInput
): Promise<{ status: 200; matches: DuplicateWarning[] } | { status: 403; error: "forbidden" } | { status: 400; error: "invalid" }> {
  const denied = authorize(actor, "household.register");
  if (denied) return denied;
  const v = validateRegistration(input);
  if (!v.ok) return { status: 400, error: "invalid" };

  const matches = await findMatches(db, {
    organisationId: actor.organisationId,
    headNameNormalized: v.value.headNameNormalized,
    // Volunteers don't see phone numbers (HK-16), so a phone alone must not
    // tell them whose number it is. Detection after saving still uses it.
    phoneNormalized: can(actor.role, "household.viewContact") ? v.value.phoneNormalized : null,
    area: v.value.area,
    memberNames: v.value.members.map((m) => m.name),
  });
  return {
    status: 200,
    matches: matches.slice(0, 3).map((m) => ({ headName: m.headName, area: m.area, registeredAt: m.createdAt, reasons: m.reasons.map((r) => r.label) })),
  };
}

/**
 * One household for the household page, with only the fields this role may
 * see: volunteers get name, area, code and size, not contact details or flags
 * (HK-16, lib/visibility.ts).
 * Another organisation's household is "not found".
 */
export async function getHousehold(db: PrismaClient, actor: Actor, householdId: string) {
  const h = await db.household.findFirst({
    where: { id: householdId, organisationId: actor.organisationId },
    include: {
      members: true,
      consents: { orderBy: { givenAt: "desc" }, include: { recordedBy: { select: { name: true } } } },
      registeredBy: { select: { name: true } },
      organisation: { select: { name: true } },
      mergedInto: { select: { id: true, code: true } },
    },
  });
  if (!h) return null;

  const order = (relation: string) => {
    const i = (["head", "spouse", "parent", "sibling", "child"] as string[]).indexOf(relation);
    return i === -1 ? 99 : i;
  };
  const members = [...h.members].sort((a, b) => order(a.relation) - order(b.relation));

  return hideRestrictedFields(actor.role, {
    id: h.id,
    code: h.code,
    status: h.status,
    mergedInto: h.mergedInto,
    organisationId: h.organisationId,
    organisationName: h.organisation.name,
    headName: h.headName,
    area: h.area,
    createdAt: h.createdAt,
    registeredById: h.registeredById,
    registeredBy: h.registeredBy.name,
    size: h.members.length,
    members: members.map((m) => ({
      name: m.name,
      relation: m.relation,
      sex: m.sex,
      ageBand: m.ageBand,
    })),
    phone: h.phone,
    address: h.address,
    notes: h.notes,
    flags: h.vulnerabilityFlags,
    consent: h.consents[0]
      ? { textVersion: h.consents[0].textVersion, givenAt: h.consents[0].givenAt, recordedBy: h.consents[0].recordedBy.name, withdrawnAt: h.consents[0].withdrawnAt }
      : null,
  });
}

export type HouseholdView = NonNullable<Awaited<ReturnType<typeof getHousehold>>>;

export async function listKnownAreas(db: PrismaClient, actor: Actor): Promise<string[]> {
  const rows = await db.household.findMany({
    where: { organisationId: actor.organisationId },
    distinct: ["area"],
    select: { area: true },
    orderBy: { area: "asc" },
  });
  return rows.map((r) => r.area);
}
