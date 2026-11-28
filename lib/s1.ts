// S1 measurement (MH-10): how well does duplicate detection find the 50
// labelled pairs from MH-08, and how many pairs does it flag that are NOT
// duplicates?
//
//   recall      = labelled pairs flagged / labelled pairs   (S1 target: >= 90%)
//   false flags = flagged pairs that are not in the label file
//
// A pair counts as flagged if a DuplicateCandidate links its two households,
// in either order and with any status (open, merged or dismissed): it was
// flagged, whatever a reviewer decided afterwards.

import type { PrismaClient } from "@/generated/prisma/client";

export const S1_TARGET = 0.9;

export type LabelledPair = { pair: string; type: string; original: { id: string }; duplicate: { id: string } };
export type Candidate = { householdAId: string; householdBId: string; score: number; status: string };

export type S1Result = {
  labelled: number;
  found: number;
  recall: number; // 0..1
  meetsTarget: boolean;
  byType: { type: string; labelled: number; found: number }[];
  missed: LabelledPair[];
  falseFlags: Candidate[];
  candidates: number; // distinct flagged pairs
};

// Same key whichever household is A and which is B.
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function measureS1(labels: LabelledPair[], candidates: Candidate[]): S1Result {
  if (labels.length === 0) throw new Error("the label file has no pairs");

  // Keep one candidate per household pair (the highest score) in case both orders exist.
  const flagged = new Map<string, Candidate>();
  for (const c of candidates) {
    const key = pairKey(c.householdAId, c.householdBId);
    const seen = flagged.get(key);
    if (!seen || c.score > seen.score) flagged.set(key, c);
  }

  const labelledKeys = new Set(labels.map((l) => pairKey(l.original.id, l.duplicate.id)));
  const missed = labels.filter((l) => !flagged.has(pairKey(l.original.id, l.duplicate.id)));
  const found = labels.length - missed.length;

  const types = [...new Set(labels.map((l) => l.type))];
  const byType = types.map((type) => {
    const ofType = labels.filter((l) => l.type === type);
    return { type, labelled: ofType.length, found: ofType.filter((l) => !missed.includes(l)).length };
  });

  const falseFlags = [...flagged.entries()].filter(([key]) => !labelledKeys.has(key)).map(([, c]) => c);
  const recall = found / labels.length;

  return {
    labelled: labels.length,
    found,
    recall,
    meetsTarget: recall >= S1_TARGET,
    byType,
    missed,
    falseFlags,
    candidates: flagged.size,
  };
}

// Duplicate candidates between households of one organisation (the Demo NGO).
export async function loadCandidates(db: PrismaClient, organisationId: string): Promise<Candidate[]> {
  return db.duplicateCandidate.findMany({
    where: { householdA: { organisationId }, householdB: { organisationId } },
    select: { householdAId: true, householdBId: true, score: true, status: true },
  });
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function formatS1Report(
  r: S1Result,
  opts: { date: Date; organisation: string; names: Map<string, string> }
): string {
  const name = (id: string) => opts.names.get(id) ?? id;
  const lines = [
    `# S1 duplicate detection report`,
    ``,
    `- Date: ${opts.date.toISOString()}`,
    `- Organisation: ${opts.organisation}`,
    `- Labelled pairs: ${r.labelled} (prisma/seed-data/duplicate-labels.json)`,
    `- Flagged pairs in the database: ${r.candidates}`,
    ``,
    `## Result`,
    ``,
    `| Measure | Value |`,
    `| --- | --- |`,
    `| Recall (labelled pairs flagged) | **${r.found} / ${r.labelled} = ${pct(r.recall)}** |`,
    `| S1 target (recall >= ${pct(S1_TARGET)}) | ${r.meetsTarget ? "MET" : "NOT MET"} |`,
    `| False flags (flagged, not labelled) | **${r.falseFlags.length}** |`,
    ``,
    `## Recall by variation type`,
    ``,
    `| Type | Found | Labelled | Recall |`,
    `| --- | --- | --- | --- |`,
    ...r.byType.map((t) => `| ${t.type} | ${t.found} | ${t.labelled} | ${pct(t.found / t.labelled)} |`),
    ``,
    `## Missed pairs (${r.missed.length})`,
    ``,
    ...(r.missed.length
      ? r.missed.map((m) => `- ${m.pair} (${m.type}): ${name(m.original.id)} / ${name(m.duplicate.id)}`)
      : ["None."]),
    ``,
    `## False flags (${r.falseFlags.length})`,
    ``,
    ...(r.falseFlags.length
      ? r.falseFlags.map(
          (c) => `- ${name(c.householdAId)} / ${name(c.householdBId)} (score ${c.score.toFixed(2)}, ${c.status})`
        )
      : ["None."]),
    ``,
  ];
  return lines.join("\n");
}
