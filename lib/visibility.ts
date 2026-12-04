import type { Role } from "@/generated/prisma/client";
import { can, type Permission } from "@/lib/permissions";

// Field-level hiding by role (HK-16). Every response that carries household
// data goes through here, so the rule lives in one place: a restricted field
// is replaced with null unless the role has the permission next to it.
// Volunteers are left with name, area, code, size and pickup status.

export const HOUSEHOLD_FIELD_PERMISSIONS = {
  phone: "household.viewContact",
  address: "household.viewContact",
  notes: "household.viewContact",
  members: "household.viewContact",
  flags: "household.viewFlags",
} as const satisfies Record<string, Permission>;

export type RestrictedHouseholdField = keyof typeof HOUSEHOLD_FIELD_PERMISSIONS;

type Hidden<T> = { [K in keyof T]: K extends RestrictedHouseholdField ? T[K] | null : T[K] };

export function hideRestrictedFields<T extends object>(role: Role, household: T): Hidden<T> {
  const out = { ...household } as Record<string, unknown>;
  for (const [field, permission] of Object.entries(HOUSEHOLD_FIELD_PERMISSIONS)) {
    if (field in out && !can(role, permission)) out[field] = null;
  }
  return out as Hidden<T>;
}

export type ShownProxy = { name: string; relation: string; idOrNote: string | null };

/**
 * Who collected for a household. The proxy's ID number or note is the same
 * kind of detail as a phone number, so volunteers get the name and relation only.
 */
export function shownProxy(
  role: Role,
  row: { proxyName: string | null; proxyRelation: string | null; proxyIdOrNote: string | null }
): ShownProxy | null {
  if (!row.proxyName) return null;
  return {
    name: row.proxyName,
    relation: row.proxyRelation ?? "",
    idOrNote: can(role, "household.viewContact") ? (row.proxyIdOrNote ?? "") : null,
  };
}
