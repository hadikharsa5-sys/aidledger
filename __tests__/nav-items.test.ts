import { describe, expect, it } from "vitest";
import { navItems } from "../app/nav-items";

// The pages themselves read the session and database, so they are covered by
// e2e/home.spec.ts; this checks which pages each role is linked to.
describe("navigation by role", () => {
  const hrefs = (role: Parameters<typeof navItems>[0]) => navItems(role).map((l) => l.href);

  it("gives volunteers home, rounds and registration only", () => {
    expect(hrefs("VOLUNTEER")).toEqual(["/", "/rounds", "/households/new"]);
  });

  it("gives managers, coordinators and admins the review pages too", () => {
    for (const role of ["MANAGER", "COORDINATOR", "ADMIN"] as const) {
      expect(hrefs(role)).toEqual(["/", "/rounds", "/households/new", "/duplicates", "/audit"]);
    }
  });
});
