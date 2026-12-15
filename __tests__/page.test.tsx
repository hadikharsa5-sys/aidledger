import { describe, expect, it } from "vitest";
import { homeLinks } from "../app/home-links";

// The home page itself reads the session and database, so it is covered by
// e2e/home.spec.ts; this checks which links each role gets.
describe("home page links", () => {
  const hrefs = (role: Parameters<typeof homeLinks>[0]) => homeLinks(role).map((l) => l.href);

  it("gives volunteers rounds and registration only", () => {
    expect(hrefs("VOLUNTEER")).toEqual(["/rounds", "/households/new"]);
  });

  it("gives managers the review pages but not round planning", () => {
    expect(hrefs("MANAGER")).toEqual(["/rounds", "/households/new", "/duplicates", "/audit"]);
  });

  it("gives coordinators and admins every page", () => {
    for (const role of ["COORDINATOR", "ADMIN"] as const) {
      expect(hrefs(role)).toEqual(["/rounds", "/households/new", "/rounds/new", "/duplicates", "/audit"]);
    }
  });
});
