import { randomInt } from "node:crypto";
import type { HouseholdStatus } from "@/generated/prisma/client";
import { authorize, can } from "@/lib/permissions";
import type { Actor } from "@/lib/pickups";

// The code is random, so it says nothing about the family, and it uses no
// characters that are easy to confuse when read out or typed (0/O, 1/I).
// Same format as the seed data: AL- followed by 6 characters.

export const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const CODE_PATTERN = /^AL-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;

export function generateHouseholdCode(random: (max: number) => number = randomInt): string {
  let s = "";
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[random(CODE_ALPHABET.length)];
  return `AL-${s}`;
}

// The only thing a QR card holds. Kept as its own function so the tests can
// check that nothing else ever ends up in it.
export function qrPayload(household: { code: string }): string {
  return household.code;
}

// The volunteer who registered a family prints its first card straight
// away; after that, reprinting a lost card is a coordinator's job.
export const FIRST_PRINT_WINDOW_MS = 24 * 60 * 60 * 1000;

export function canPrintCard(
  actor: Actor,
  household: { organisationId: string; registeredById: string; createdAt: Date },
  now: Date = new Date()
): boolean {
  if (household.organisationId !== actor.organisationId) return false;
  if (can(actor.role, "household.edit")) return true;
  if (authorize(actor, "household.register")) return false;
  return household.registeredById === actor.userId && now.getTime() - household.createdAt.getTime() < FIRST_PRINT_WINDOW_MS;
}

// A merged household's old card already points to the household it was merged
// into, and an inactive household gets no aid, so neither gets a new card.
export function cardBlockedReason(household: { status: HouseholdStatus }): "merged" | "inactive" | null {
  if (household.status === "MERGED") return "merged";
  if (household.status === "INACTIVE") return "inactive";
  return null;
}
