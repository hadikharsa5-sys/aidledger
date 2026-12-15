import type { Role } from "@/generated/prisma/client";
import { can, type Permission } from "@/lib/permissions";

// The pages linked from the home page, with the permission each needs.
const LINKS: { href: string; title: string; text: string; permission?: Permission }[] = [
  { href: "/rounds", title: "Distribution rounds", text: "See rounds, their items and who has collected." },
  { href: "/households/new", title: "Register a household", text: "Add a family with consent and print its card.", permission: "household.register" },
  { href: "/rounds/new", title: "New round", text: "Plan a distribution: date, place, items and who is eligible.", permission: "round.manage" },
  { href: "/duplicates", title: "Possible duplicates", text: "Review households that may be registered twice.", permission: "duplicate.review" },
  { href: "/audit", title: "Audit log", text: "Who changed what, and when.", permission: "audit.view" },
];

/** The home page links this role may open. */
export function homeLinks(role: Role) {
  return LINKS.filter((l) => !l.permission || can(role, l.permission));
}
