import type { Role } from "@/generated/prisma/client";
import { can, type Permission } from "@/lib/permissions";

export type NavIcon = "home" | "rounds" | "register" | "duplicates" | "audit";

// label: sidebar, short: bottom bar on phones, title and text: the cards on the home page.
export type NavItem = { href: string; label: string; short: string; title: string; text: string; icon: NavIcon; permission?: Permission };

// Every page in the navigation, with the permission it needs. Only pages that exist and that
// the role can use are listed, so nobody gets a link that ends in "forbidden".
const ITEMS: NavItem[] = [
  { href: "/", label: "Home", short: "Home", title: "Home", text: "Open rounds and where to start.", icon: "home" },
  {
    href: "/rounds",
    label: "Rounds",
    short: "Rounds",
    title: "Distribution rounds",
    icon: "rounds",
    text: "See rounds, their items and who has collected.",
  },
  {
    href: "/households/new",
    label: "Register household",
    short: "Register",
    title: "Register a household",
    icon: "register",
    text: "Add a family with consent and print its card.",
    permission: "household.register",
  },
  {
    href: "/duplicates",
    label: "Duplicates",
    short: "Duplicates",
    title: "Possible duplicates",
    icon: "duplicates",
    text: "Review households that may be registered twice.",
    permission: "duplicate.review",
  },
  {
    href: "/audit",
    label: "Audit log",
    short: "Audit",
    title: "Audit log",
    icon: "audit",
    text: "Who changed what, and when.",
    permission: "audit.view",
  },
];

/** The navigation items this role may open. */
export function navItems(role: Role) {
  return ITEMS.filter((i) => !i.permission || can(role, i.permission));
}
