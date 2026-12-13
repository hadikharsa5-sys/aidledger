import { normalizeName } from "@/lib/normalize";
import type { OfflineHousehold, OfflineRound } from "@/lib/offline-round";
import { normaliseCode, type LookupResult } from "@/lib/pickup-lookup";

// The phone's copy of the open round (HK-23), kept in IndexedDB so the pickup
// screen can still check cards with no signal. Browser only.
//
// It is wiped on logout, when the login page shows (the next user of a shared
// phone), when the round is no longer open, and after a day in any case.

const DB_NAME = "aidledger-offline";
const STORE = "rounds";
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const PAGE_CACHE_PREFIX = "aidledger-";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "roundId" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function saveRound(round: OfflineRound): Promise<void> {
  await run("readwrite", (s) => s.put(round));
}

export async function forgetRound(roundId: string): Promise<void> {
  await run("readwrite", (s) => s.delete(roundId));
}

export async function loadRound(roundId: string, now = Date.now()): Promise<OfflineRound | null> {
  const round = (await run("readonly", (s) => s.get(roundId))) as OfflineRound | undefined;
  if (!round) return null;
  if (now - Date.parse(round.savedAt) > MAX_AGE_MS) {
    await forgetRound(roundId);
    return null;
  }
  return round;
}

/** Everything this app keeps on the phone: the round lists and the saved pages. */
export async function clearOfflineData(): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
  if (typeof caches !== "undefined") {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith(PAGE_CACHE_PREFIX)).map((k) => caches.delete(k)));
  }
}

/**
 * Fetches the round's list and keeps it. A round that is closed, gone or not
 * ours any more is forgotten. With no signal the saved copy is returned.
 */
export async function refreshRound(roundId: string): Promise<OfflineRound | null> {
  let res: Response;
  try {
    res = await fetch(`/api/rounds/${encodeURIComponent(roundId)}/offline`, { cache: "no-store" });
  } catch {
    return loadRound(roundId);
  }
  // Logged out: the proxy sends the request to the login page. The page itself
  // goes there on the next action, and the login page clears the phone.
  if (res.redirected || res.status >= 500) return loadRound(roundId);
  if (!res.ok) {
    await forgetRound(roundId);
    return null;
  }
  const body = (await res.json()) as { round: OfflineRound };
  await saveRound(body.round);
  return body.round;
}

/** After a pickup is recorded online, so the copy on this phone doesn't still say "eligible". */
export async function markCollected(
  roundId: string,
  code: string,
  pickup: { point: string | null; proxy: { name: string; relation: string } | null },
  volunteer = "You"
): Promise<void> {
  const round = await loadRound(roundId);
  const h = round?.households.find((x) => x.code === code);
  if (!round || !h) return;
  h.collected = {
    at: new Date().toISOString(),
    volunteer,
    point: pickup.point,
    proxy: pickup.proxy ? { ...pickup.proxy, idOrNote: null } : null,
  };
  await saveRound(round);
}

function summary(h: OfflineHousehold) {
  return { id: h.id, code: h.code, headName: h.headName, area: h.area, size: h.size };
}

function toResult(h: OfflineHousehold): Extract<LookupResult, { household: unknown }> {
  if (!h.collected) return { state: "eligible", household: summary(h) };
  return {
    state: "collected",
    household: summary(h),
    // pickupId stays empty: a pickup can't be voided from the saved copy.
    existing: { pickupId: "", at: new Date(h.collected.at), volunteer: h.collected.volunteer, point: h.collected.point, proxy: h.collected.proxy },
  };
}

/** A card checked against the saved list. Not on it means not eligible or not ours. */
export function lookupSaved(round: OfflineRound, code: string): LookupResult {
  const clean = normaliseCode(code);
  const h = clean ? round.households.find((x) => x.code.toUpperCase() === clean) : undefined;
  return h ? toResult(h) : { state: "not_found" };
}

/** Search the saved list by name or card code (phone numbers are not kept). */
export function searchSaved(round: OfflineRound, query: string, limit = 20) {
  const code = normaliseCode(query);
  const name = normalizeName(query);
  return round.households
    .filter((h) => (code.length >= 4 && h.code.toUpperCase().startsWith(code)) || (name.length >= 2 && h.nameKey.includes(name)))
    .slice(0, limit)
    .map(toResult);
}
