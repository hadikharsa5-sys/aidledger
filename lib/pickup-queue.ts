import type { QueuedPickup, SyncOutcome, SyncResult } from "@/lib/pickup-sync";

// MR-19: pickups confirmed on a phone with no signal wait here until they are
// sent. Browser only.
//
// IndexedDB survives the app or the browser being closed, so nothing is lost
// before it syncs. This is a separate database from the round list (HK-23), on
// purpose: the round list is wiped at logout and on the login page, but a
// pickup the volunteer already handed over must not be. Each entry remembers
// who recorded it and is only ever sent by that user. The database is deleted
// as soon as it is empty, so a phone with nothing waiting keeps nothing.

const DB_NAME = "aidledger-pickup-queue";
const STORE = "pickups";
const DEVICE_KEY = "aidledger.deviceId";
export const SYNC_BATCH = 100;

export type QueueEntry = QueuedPickup & {
  userId: string;
  householdName: string;
  attempts: number;
  lastError: string | null;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "clientId" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// Saving a pickup and deleting the empty database must never overlap: a save
// that starts while the delete is pending is wiped with it. One lock covers
// both, across tabs (Web Locks), or within this tab where that's missing.
const LOCK = "aidledger-pickup-queue";
let localLock: Promise<unknown> = Promise.resolve();

function withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && "locks" in navigator && navigator.locks) {
    // request() resolves with what fn resolves with.
    return navigator.locks.request(LOCK, fn) as unknown as Promise<T>;
  }
  const run = localLock.then(fn, fn);
  localLock = run.catch(() => {});
  return run;
}

async function queueExists(): Promise<boolean> {
  // indexedDB.databases() is missing in some older browsers: assume it may exist.
  if (typeof indexedDB.databases !== "function") return true;
  return (await indexedDB.databases()).some((d) => d.name === DB_NAME);
}

/** This phone's id, kept across sessions, sent with every offline pickup. */
export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return "unknown-device";
  }
}

export async function enqueuePickup(entry: Omit<QueueEntry, "attempts" | "lastError">): Promise<void> {
  await withQueueLock(() => withStore("readwrite", (s) => s.put({ ...entry, attempts: 0, lastError: null })));
}

/** Waiting pickups, oldest first. Only the given user's, if one is given. */
export async function listQueue(userId?: string): Promise<QueueEntry[]> {
  if (!(await queueExists())) return [];
  const all = ((await withStore("readonly", (s) => s.getAll())) ?? []) as QueueEntry[];
  return all.filter((e) => !userId || e.userId === userId).sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
}

async function removeFromQueue(clientIds: string[]): Promise<void> {
  if (!clientIds.length) return;
  await withStore("readwrite", (s) => {
    clientIds.forEach((id) => s.delete(id));
  });
}

async function markFailed(entries: QueueEntry[], errors: Map<string, string>): Promise<void> {
  if (!entries.length) return;
  await withStore("readwrite", (s) => {
    entries.forEach((e) => s.put({ ...e, attempts: e.attempts + 1, lastError: errors.get(e.clientId) ?? "unknown" }));
  });
}

/** Deletes the queue's database once nothing is waiting, so an idle phone keeps nothing. */
export async function dropQueueIfEmpty(): Promise<void> {
  await withQueueLock(async () => {
    if (!(await queueExists())) return;
    const left = (await withStore("readonly", (s) => s.count())) ?? 0;
    if (left > 0) return;
    // If another tab holds the database open, the delete waits for it; a save
    // that comes after this one is queued behind the delete, so it survives.
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  });
}

export type Conflict = Extract<SyncOutcome, { outcome: "conflict" }> & { householdName: string; recordedAt: string };

export type SyncReport = {
  sent: number; // recorded on the server
  conflicts: Conflict[]; // kept on the server for the coordinator
  failed: number; // still on the phone, tried again later
  offline: boolean; // the server couldn't be reached
};

/**
 * Sends this user's waiting pickups. Recorded ones and conflicts (both now
 * safe on the server) leave the phone; the rest stay for the next try.
 */
export async function syncQueue(
  userId: string,
  send: (input: { deviceId: string; pickups: QueuedPickup[] }) => Promise<SyncResult>
): Promise<SyncReport> {
  const report: SyncReport = { sent: 0, conflicts: [], failed: 0, offline: false };
  const waiting = await listQueue(userId);
  const deviceId = getDeviceId();

  for (let i = 0; i < waiting.length; i += SYNC_BATCH) {
    const batch = waiting.slice(i, i + SYNC_BATCH);
    let res: SyncResult;
    try {
      res = await send({
        deviceId,
        pickups: batch.map(({ clientId, roundId, householdCode, recordedAt, point, proxy }) => ({ clientId, roundId, householdCode, recordedAt, point, proxy })),
      });
    } catch {
      report.offline = true;
      report.failed += waiting.length - i;
      break;
    }
    if (res.status !== 200) {
      report.failed += batch.length;
      const error = res.error;
      await markFailed(batch, new Map(batch.map((e) => [e.clientId, error])));
      continue;
    }

    const byId = new Map(batch.map((e) => [e.clientId, e]));
    const done: string[] = [];
    const errors = new Map<string, string>();
    for (const r of res.results) {
      const entry = byId.get(r.clientId);
      if (!entry) continue;
      if (r.outcome === "recorded") {
        report.sent++;
        done.push(r.clientId);
      } else if (r.outcome === "conflict") {
        report.conflicts.push({ ...r, householdName: r.household?.headName ?? entry.householdName, recordedAt: entry.recordedAt });
        done.push(r.clientId);
      } else {
        errors.set(r.clientId, r.error);
      }
    }
    // Anything the server didn't answer for stays too.
    const failed = batch.filter((e) => !done.includes(e.clientId));
    failed.forEach((e) => errors.has(e.clientId) || errors.set(e.clientId, "no_answer"));
    report.failed += failed.length;
    await removeFromQueue(done);
    await markFailed(failed, errors);
  }

  await dropQueueIfEmpty();
  return report;
}
