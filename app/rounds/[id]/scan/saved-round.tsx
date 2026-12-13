"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { syncOfflinePickupsAction } from "@/app/pickups/actions";
import { forgetRound, loadRound, refreshRound } from "@/lib/offline-cache";
import { enqueuePickup, listQueue, syncQueue, type Conflict, type QueueEntry } from "@/lib/pickup-queue";
import type { OfflineRound } from "@/lib/offline-round";
import { keepForOffline } from "@/app/service-worker";

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

export function useOnline() {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true
  );
}

/**
 * The round's list kept on this phone (HK-23). Fetched when the pickup screen
 * opens and again whenever the signal comes back.
 */
export function useSavedRound(roundId: string) {
  const [saved, setSaved] = useState<OfflineRound | null>(null);
  const online = useOnline();

  useEffect(() => {
    let live = true;
    const refresh = () =>
      refreshRound(roundId)
        .then((r) => live && setSaved(r))
        .catch(() => {});
    refresh();
    keepForOffline().catch(() => {});
    window.addEventListener("online", refresh);
    return () => {
      live = false;
      window.removeEventListener("online", refresh);
    };
  }, [roundId]);

  const reload = useCallback(() => {
    loadRound(roundId)
      .then(setSaved)
      .catch(() => {});
  }, [roundId]);

  return { saved, online, reload };
}

const RETRY_MS = 15_000;
const SYNCED_NOTICE_MS = 60_000;

export type OfflineQueue = {
  waiting: number; // this user's pickups still on the phone
  stuck: number; // of those, ones the server answered but couldn't store yet
  syncing: boolean;
  synced: { count: number; at: number } | null; // the last sync that sent something
  conflicts: Conflict[]; // shown once, until the volunteer dismisses them
  add: (entry: Omit<QueueEntry, "attempts" | "lastError" | "userId">) => Promise<void>;
  dismissConflicts: () => void;
};

/**
 * MR-19: pickups confirmed with no signal. They wait on the phone and are sent
 * when the page opens, when the signal comes back, and every 15 s while any
 * are waiting (navigator.onLine can say "online" with no real connection).
 */
export function useOfflineQueue(userId: string): OfflineQueue {
  const [waiting, setWaiting] = useState(0);
  const [stuck, setStuck] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [synced, setSynced] = useState<OfflineQueue["synced"]>(null);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const running = useRef(false);

  const count = useCallback(async () => {
    const left = await listQueue(userId).catch(() => [] as QueueEntry[]);
    setWaiting(left.length);
    setStuck(left.filter((e) => e.attempts > 0 && e.lastError !== "no_answer").length);
    return left.length;
  }, [userId]);

  const sync = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      if ((await count()) === 0) return;
      setSyncing(true);
      const report = await syncQueue(userId, syncOfflinePickupsAction);
      // Conflicts reached the server too, but get their own alert, not "synced".
      const sent = report.sent;
      if (sent > 0) setSynced({ count: sent, at: Date.now() });
      if (report.conflicts.length) setConflicts((c) => [...c, ...report.conflicts]);
    } catch {
      // Tried again on the next signal or timer.
    } finally {
      running.current = false;
      setSyncing(false);
      await count();
    }
  }, [count, userId]);

  useEffect(() => {
    // Defer the first run so it doesn't set state in the effect's own pass.
    const first = setTimeout(sync, 0);
    window.addEventListener("online", sync);
    return () => {
      clearTimeout(first);
      window.removeEventListener("online", sync);
    };
  }, [sync]);

  useEffect(() => {
    if (waiting === 0) return;
    const t = setInterval(sync, RETRY_MS);
    return () => clearInterval(t);
  }, [waiting, sync]);

  useEffect(() => {
    if (!synced) return;
    const t = setTimeout(() => setSynced(null), SYNCED_NOTICE_MS);
    return () => clearTimeout(t);
  }, [synced]);

  const add = useCallback(
    async (entry: Omit<QueueEntry, "attempts" | "lastError" | "userId">) => {
      await enqueuePickup({ ...entry, userId });
      await count();
      // The signal may already be back (or the failure was a blip).
      setTimeout(sync, 0);
    },
    [count, sync, userId]
  );

  return { waiting, stuck, syncing, synced, conflicts, add, dismissConflicts: () => setConflicts([]) };
}

/** Shown on the pickup screen of a round that isn't open: its list goes. */
export function ForgetSavedRound({ roundId }: { roundId: string }) {
  useEffect(() => {
    forgetRound(roundId).catch(() => {});
  }, [roundId]);
  return null;
}
