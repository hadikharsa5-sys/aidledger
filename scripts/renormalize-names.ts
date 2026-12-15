// Recompute headNameNormalized for every household (AH-17).
// Run with: npm run db:renormalize
//
// Run it after changing lib/normalize or name-variants.json, then run
// `npm run db:detect` so existing households are checked with the new forms.
// Safe to run more than once: rows that are already up to date are skipped.
import "dotenv/config";
import { createPrismaClient } from "../lib/db";
import { renormalizeHeadNames } from "../lib/renormalize";

async function main() {
  const db = createPrismaClient();
  try {
    const r = await renormalizeHeadNames(db);
    console.log(`Checked ${r.checked} households, updated ${r.updated}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
