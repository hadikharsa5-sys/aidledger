import type { PrismaClient } from "@/generated/prisma/client";
import { normalizeName } from "@/lib/normalize";

// headNameNormalized is computed when a household is saved. After a change to
// the normalisation rules or to name-variants.json (AH-17), older rows still
// hold the old value, so matching would compare old and new forms.
// This recomputes it for every household and returns how many rows changed.
export async function renormalizeHeadNames(db: PrismaClient, batchSize = 500): Promise<{ checked: number; updated: number }> {
  let checked = 0;
  let updated = 0;
  let cursor: string | undefined;
  for (;;) {
    const rows = await db.household.findMany({
      select: { id: true, headName: true, headNameNormalized: true },
      orderBy: { id: "asc" },
      take: batchSize,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (rows.length === 0) break;
    for (const row of rows) {
      checked++;
      const next = normalizeName(row.headName);
      if (next !== row.headNameNormalized) {
        await db.household.update({ where: { id: row.id }, data: { headNameNormalized: next } });
        updated++;
      }
    }
    cursor = rows[rows.length - 1].id;
  }
  return { checked, updated };
}
