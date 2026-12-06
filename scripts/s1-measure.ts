// S1 measurement script (MH-10).
// Run with: npm run s1
//
// Reads the MH-08 label file and the DuplicateCandidate table for the Demo NGO,
// prints recall and false flags, and saves a dated report in reports/s1/.
// Run `npm run db:seed`, then `npm run db:detect` (duplicate detection, AH-12), then this.
import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPrismaClient } from "../lib/db";
import { formatS1Report, loadCandidates, measureS1, S1_TARGET } from "../lib/s1";
import labelFile from "../prisma/seed-data/duplicate-labels.json";

const ORGANISATION = "Demo NGO";
const REPORT_DIR = join(__dirname, "..", "reports", "s1");

async function main() {
  const db = createPrismaClient();
  try {
    const org = await db.organisation.findFirst({ where: { name: ORGANISATION } });
    if (!org) throw new Error(`No "${ORGANISATION}" in the database. Run \`npm run db:seed\` first.`);

    // The label file must describe what is actually in the database.
    const ids = labelFile.pairs.flatMap((p) => [p.original.id, p.duplicate.id]);
    const households = await db.household.findMany({
      where: { id: { in: ids }, organisationId: org.id },
      select: { id: true, code: true, headName: true },
    });
    if (households.length !== ids.length) {
      throw new Error(
        `Only ${households.length} of the ${ids.length} labelled households are in the database. ` +
          "Re-run `npm run db:seed` (with the default 500 households)."
      );
    }

    const candidates = await loadCandidates(db, org.id);
    const result = measureS1(labelFile.pairs, candidates);

    // Names for the report, including households in false flags.
    const flaggedIds = result.falseFlags.flatMap((c) => [c.householdAId, c.householdBId]);
    const named = await db.household.findMany({
      where: { id: { in: [...ids, ...flaggedIds] } },
      select: { id: true, code: true, headName: true },
    });
    const names = new Map(named.map((h) => [h.id, `${h.headName} [${h.code}]`]));

    const date = new Date();
    const report = formatS1Report(result, { date, organisation: ORGANISATION, names });
    mkdirSync(REPORT_DIR, { recursive: true });
    const stamp = date.toISOString().slice(0, 16).replace("T", "-").replace(":", ""); // 2026-11-28-1530
    const file = join(REPORT_DIR, `s1-${stamp}.md`);
    writeFileSync(file, report);

    console.log(`Recall: ${result.found}/${result.labelled} = ${(result.recall * 100).toFixed(1)}% ` +
      `(target ${S1_TARGET * 100}%: ${result.meetsTarget ? "met" : "NOT met"})`);
    console.log(`False flags: ${result.falseFlags.length}`);
    if (candidates.length === 0) {
      console.log("No duplicate candidates in the database yet: has duplicate detection run? Try `npm run db:detect`.");
    }
    console.log(`Report saved to ${file}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
