// Read-only checks on the e2e database, to confirm what the browser did was
// really saved (or really not saved).
import { Client } from "pg";
import { E2E_DATABASE_URL } from "./database";

export async function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

export type SavedConsent = { code: string; textVersion: string; recordedBy: string };

/** The consent records of the households registered with this head name. */
export function consentsFor(headName: string) {
  return query<SavedConsent>(
    `SELECT h.code, c."textVersion", u.email AS "recordedBy"
       FROM "Household" h
       JOIN "Consent" c ON c."householdId" = h.id
       JOIN "User" u ON u.id = c."recordedById"
      WHERE h."headName" = $1`,
    [headName]
  );
}

export async function householdCount(headName: string) {
  const [row] = await query<{ n: number }>(`SELECT count(*)::int AS n FROM "Household" WHERE "headName" = $1`, [headName]);
  return row.n;
}
