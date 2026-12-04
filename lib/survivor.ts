// A merged household lives on in the one it was merged into (AH-15).

/** Follows mergedIntoId to the active household a merged one now lives in, if any. */
export async function resolveSurvivor<T extends { id: string; status: string; mergedIntoId: string | null }>(
  find: (id: string) => Promise<T | null>,
  household: T
): Promise<T | null> {
  let h: T | null = household;
  for (let i = 0; h && h.status === "MERGED" && h.mergedIntoId && i < 5; i++) h = await find(h.mergedIntoId);
  return h && h.status === "ACTIVE" ? h : null;
}
