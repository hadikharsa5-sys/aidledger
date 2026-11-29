// The database the end-to-end tests use. It is wiped and re-seeded on every
// run, so it must never be your dev or production database.
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql://aidledger:aidledger@localhost:5432/aidledger_e2e";

export function e2eDatabaseName(url = E2E_DATABASE_URL): string {
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith("_e2e")) {
    throw new Error(`E2E_DATABASE_URL must point at a database whose name ends in "_e2e" (got "${name}")`);
  }
  return name;
}
