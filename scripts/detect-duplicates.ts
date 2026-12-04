// Duplicate detection over existing data (AH-12).
// Run with: npx tsx scripts/detect-duplicates.ts
//
// New registrations are checked when they are saved; this script checks the
// households that are already in the database, e.g. after `npm run db:seed`.
// Pairs that already have a candidate (including dismissed ones) are skipped,
// so it is safe to run more than once. Then run `npm run s1` to measure S1.
import "dotenv/config";
import { createPrismaClient } from "../lib/db";
import { scanOrganisation } from "../lib/duplicates";

async function main() {
  const db = createPrismaClient();
  try {
    const orgs = await db.organisation.findMany({ select: { id: true, name: true } });
    for (const org of orgs) {
      const started = Date.now();
      const r = await scanOrganisation(db, org.id);
      console.log(`${org.name}: checked ${r.households} households, ${r.candidates} new candidates (${Date.now() - started} ms)`);
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
