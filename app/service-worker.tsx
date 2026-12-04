"use client";

import { useEffect } from "react";

// Registers public/sw.js (HK-23). Production only: in dev it would keep
// serving old files.
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  return null;
}

/** Asks the worker to keep this page and the files it has loaded, for use without signal. */
export async function keepForOffline() {
  if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.ready;
  const files = performance
    .getEntriesByType("resource")
    .map((e) => e.name)
    .filter((name) => new URL(name).pathname.startsWith("/_next/static/"));
  registration.active?.postMessage({ type: "keep", page: location.pathname, files });
}
