// Writes prisma/seed-data/duplicate-labels.json (MH-08).
// Run with: npm run db:labels
// Re-run and commit the file whenever the generators or name lists change;
// a unit test fails if the committed file no longer matches the seed.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildLabelFile, generateDuplicatePairs } from "./duplicates";
import { DEFAULT_HOUSEHOLD_COUNT, generateHouseholds } from "./households";

const LABEL_FILE = join(__dirname, "duplicate-labels.json");

const households = generateHouseholds({ count: DEFAULT_HOUSEHOLD_COUNT });
const pairs = generateDuplicatePairs(households);
writeFileSync(LABEL_FILE, JSON.stringify(buildLabelFile(pairs, households.length), null, 2) + "\n");
console.log(`Wrote ${pairs.length} labelled duplicate pairs to ${LABEL_FILE}`);
