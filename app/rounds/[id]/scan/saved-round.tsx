"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { forgetRound, loadRound, refreshRound } from "@/lib/offline-cache";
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

/** Shown on the pickup screen of a round that isn't open: its list goes. */
export function ForgetSavedRound({ roundId }: { roundId: string }) {
  useEffect(() => {
    forgetRound(roundId).catch(() => {});
  }, [roundId]);
  return null;
}
