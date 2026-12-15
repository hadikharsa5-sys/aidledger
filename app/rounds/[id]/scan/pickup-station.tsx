"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type QrScannerType from "qr-scanner";
import { ArrowLeft } from "lucide-react";
import { lookupCardAction, recordPickupAction, searchHouseholdsAction } from "@/app/pickups/actions";
import type { Eligibility } from "@/lib/eligibility";
import { lookupSaved, markCollected, searchSaved } from "@/lib/offline-cache";
import { getDeviceId, type Conflict } from "@/lib/pickup-queue";
import type { OfflineRound } from "@/lib/offline-round";
import type { HouseholdSummary, LookupResult, SearchResult } from "@/lib/pickup-lookup";
import type { PickupResult, Proxy } from "@/lib/pickups";
import { FLAG_LABEL } from "../../ui";
import { VoidButton } from "../void-button";
import { useOfflineQueue, useSavedRound, type OfflineQueue } from "./saved-round";

// MR-13 (scan with search fallback) and MR-14 (result screens, proxy pickup),
// following the MR-08 designs in docs/design/pickup-screens.html.
// The camera opens once and stays open between families, because starting it is
// slow on old phones (MR-09). Scans are ignored while a result is on screen.

type Round = { id: string; name: string; items: { name: string; quantity: number }[]; eligibility: Eligibility };
type View =
  | { kind: "scan" }
  | { kind: "search" }
  | { kind: "result"; result: LookupResult; fromSaved?: boolean }
  | { kind: "savedOffline"; name: string };

const POINT_KEY = "aidledger.pickupPoint";
const SAME_CODE_COOLDOWN_MS = 3000;

export function PickupStation({ round, initialCollected, canVoid, userId }: { round: Round; initialCollected: number; canVoid: boolean; userId: string }) {
  const [view, setView] = useState<View>({ kind: "scan" });
  const [collected, setCollected] = useState(initialCollected);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const last = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const { saved, online, reload } = useSavedRound(round.id);
  const queue = useOfflineQueue(userId);

  // The table / point is set once per volunteer and remembered on this phone.
  // Kept in a ref (the input is uncontrolled) so restoring it doesn't re-render.
  const pointRef = useRef("");
  const pointInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(POINT_KEY);
      if (saved && pointInput.current) {
        pointInput.current.value = saved;
        pointRef.current = saved;
      }
    } catch {}
  }, []);
  const savePoint = (value: string) => {
    pointRef.current = value;
    try {
      localStorage.setItem(POINT_KEY, value);
    } catch {}
  };
  const getPoint = () => pointRef.current;

  const lookup = useCallback(
    (code: string) => {
      startTransition(async () => {
        let result: LookupResult;
        let fromSaved = false;
        try {
          result = await lookupCardAction(round.id, code);
        } catch (err) {
          // No signal: check the card against the list kept on this phone.
          if (!saved) throw err;
          result = lookupSaved(saved, code);
          fromSaved = true;
        }
        setNotice(null);
        setView({ kind: "result", result, fromSaved });
      });
    },
    [round.id, saved]
  );

  const onScan = useCallback(
    (code: string) => {
      const now = Date.now();
      if (pending) return;
      if (code === last.current.code && now - last.current.at < SAME_CODE_COOLDOWN_MS) return;
      last.current = { code, at: now };
      lookup(code);
    },
    [lookup, pending]
  );

  const nextFamily = () => {
    last.current = { code: "", at: 0 };
    setView({ kind: "scan" });
  };

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-4 pb-6 pt-4 text-[17px] md:pt-8">
      <header className="mb-3 flex items-start justify-between gap-3">
        <div>
          <Link href={`/rounds/${round.id}`} className="inline-flex items-center gap-1.5 text-sm text-ink-2 hover:text-ink">
            <ArrowLeft className="size-4" aria-hidden />
            Round
          </Link>
          <h1 className="text-[22px] font-semibold leading-[30px]">{round.name}</h1>
        </div>
        <p className="shrink-0 rounded-lg bg-brand-subtle px-3 py-1.5 text-right text-sm text-brand" aria-live="polite">
          Collected
          <br />
          <span className="text-lg font-semibold tabular-nums">{collected}</span>
        </p>
      </header>

      <SavedStatus saved={saved} online={online} queue={queue} />
      <SyncConflicts conflicts={queue.conflicts} onDismiss={queue.dismissConflicts} />

      {/* Kept mounted (only hidden) so the camera doesn't restart for every family. */}
      <section hidden={view.kind !== "scan"} aria-label="Scan a card">
        <Camera paused={view.kind !== "scan" || pending} onCode={onScan} />
        {notice && (
          <p role="status" className="mt-3 rounded-md bg-success px-4 py-3 font-semibold text-white">
            ✓ {notice}
          </p>
        )}
        {pending && <p className="mt-3 text-center text-ink-2">Checking card…</p>}
        <TypeCode onSubmit={lookup} disabled={pending} />
        <button type="button" onClick={() => setView({ kind: "search" })} className="mt-3 flex w-full items-center justify-center gap-2 rounded-md border border-line-strong bg-surface px-4 py-3 text-lg font-semibold">
          No card? Search instead
        </button>
        <label className="mt-4 block text-sm text-ink-2">
          Your table or point (optional)
          <input
            ref={pointInput}
            defaultValue=""
            onChange={(e) => savePoint(e.target.value)}
            maxLength={40}
            placeholder="e.g. Table 2"
            className="mt-1 block w-full rounded-md border border-line bg-surface px-3.5 py-3 text-base focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
          />
        </label>
      </section>

      {view.kind === "search" && (
        <Search
          roundId={round.id}
          saved={saved}
          onPick={(h) => lookup(h.code)}
          onBack={nextFamily}
          busy={pending}
        />
      )}

      {view.kind === "result" && (
        <Result
          round={round}
          result={view.result}
          fromSaved={view.fromSaved ?? false}
          getPoint={getPoint}
          onRecorded={(name) => {
            reload();
            setCollected((n) => n + 1);
            setNotice(`Recorded for ${name}`);
            nextFamily();
          }}
          onReplace={(result) => setView({ kind: "result", result })}
          onRelookup={lookup}
          onSavedOffline={(name) => {
            reload();
            setNotice(null);
            setView({ kind: "savedOffline", name });
          }}
          queue={queue}
          canVoid={canVoid}
          onVoided={(code) => {
            setCollected((n) => Math.max(0, n - 1));
            lookup(code);
          }}
          onNext={nextFamily}
          onSearch={() => setView({ kind: "search" })}
        />
      )}

      {view.kind === "savedOffline" && <SavedOffline name={view.name} onNext={nextFamily} />}
    </main>
  );
}

// ---------------------------------------------------------------------------
// Working without signal (HK-23)

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function SavedStatus({ saved, online, queue }: { saved: OfflineRound | null; online: boolean; queue: OfflineQueue }) {
  if (online && queue.waiting > 0) {
    return (
      <div role="status" className="mb-3 rounded-md bg-info-subtle px-4 py-3 text-info">
        <p className="font-semibold">
          {queue.syncing ? "Sending" : "Waiting to send"} {plural(queue.waiting, "pickup")} saved with no signal
        </p>
        <p className="text-sm">
          {queue.stuck > 0
            ? `${plural(queue.stuck, "pickup")} couldn't be sent yet. They stay on this phone and are tried again every few seconds. If this lasts, tell the coordinator.`
            : "They stay on this phone until the server has them. Keep the app open if you can."}
        </p>
      </div>
    );
  }
  if (online && queue.synced) {
    return (
      <p role="status" className="mb-3 rounded-md bg-success px-4 py-2 font-semibold text-white">
        ● Back online · {plural(queue.synced.count, "pickup")} synced
      </p>
    );
  }
  if (online) {
    if (!saved) return null;
    return (
      <p className="mb-3 text-sm text-ink-2">
        Ready for no signal: {saved.households.length} families saved {formatWhen(new Date(saved.savedAt))}
      </p>
    );
  }
  return (
    <div role="status" className="mb-3 rounded-md bg-warning-subtle px-4 py-3 text-warning">
      <p className="flex justify-between gap-2 font-semibold">
        <span>
          <span aria-hidden="true">⚠ </span>
          <span>No signal</span>
        </span>
        {queue.waiting > 0 && <span>{plural(queue.waiting, "pickup")} not yet synced</span>}
      </p>
      <p className="text-sm">
        {saved
          ? `Cards are checked against the list saved ${formatWhen(new Date(saved.savedAt))}. Pickups made on other phones since then don't show. Pickups you confirm are saved on this phone and sent when the signal is back.`
          : "This round's list isn't saved on this phone, so cards can't be checked until the signal is back."}
      </p>
    </div>
  );
}

/** MR-19: what happened to an offline pickup the server couldn't record. Shown once. */
function conflictText(c: Conflict) {
  const who = c.householdName;
  switch (c.reason) {
    case "already_collected":
      return c.existing
        ? `${who} had already collected at ${formatWhen(c.existing.at)} (${c.existing.volunteer}) on another phone.`
        : `${who} had already collected on another phone.`;
    case "round_not_open":
      return `The round was closed before ${who}'s pickup reached the server.`;
    case "not_eligible":
      return `${who} is not eligible for this round (the list on the phone was out of date).`;
    case "household_merged":
    case "household_inactive":
      return `${who}'s record changed while the phone had no signal.`;
    case "household_not_found":
      return `The card ${who} isn't registered.`;
    default:
      return `${who}'s pickup couldn't be recorded.`;
  }
}

function SyncConflicts({ conflicts, onDismiss }: { conflicts: Conflict[]; onDismiss: () => void }) {
  if (!conflicts.length) return null;
  return (
    <div role="alert" className="mb-3 rounded-md bg-danger-subtle px-4 py-3 text-danger">
      <p className="font-semibold">Sync conflict: {plural(conflicts.length, "pickup needs", "pickups need")} the coordinator</p>
      <ul className="mt-1 list-disc pl-5 text-sm">
        {conflicts.map((c) => (
          <li key={c.clientId}>
            <bdi>{conflictText(c)}</bdi> Your pickup was kept and flagged.
          </li>
        ))}
      </ul>
      <button type="button" onClick={onDismiss} className="mt-2 rounded-md border border-danger px-3 py-1 text-sm font-semibold">
        OK
      </button>
    </div>
  );
}

/** MR-19: blue, not green, because the server hasn't confirmed it yet. */
function SavedOffline({ name, onNext }: { name: string; onNext: () => void }) {
  return (
    <section className="flex flex-1 flex-col">
      <Banner tone="blue" icon="⇅" title="Saved offline" line="Not yet confirmed. It will sync when the signal returns." />
      <p className="mt-4 text-2xl font-semibold">
        <bdi>{name}</bdi>
      </p>
      <p className="mt-2 text-ink-2">
        If this family already collected on another phone, the coordinator is told after the sync. Nothing is lost if the app is closed.
      </p>
      <div className="mt-auto grid gap-2 pt-6">
        <button type="button" onClick={onNext} className="w-full rounded-md bg-brand px-4 py-4 text-xl font-semibold text-white hover:bg-brand-hover">
          Next family
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Camera

function Camera({ paused, onCode }: { paused: boolean; onCode: (code: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerRef = useRef<QrScannerType | null>(null);
  const pausedRef = useRef(paused);
  const onCodeRef = useRef(onCode);
  const [state, setState] = useState<"starting" | "on" | "error">("starting");
  const [error, setError] = useState("");
  const [hasFlash, setHasFlash] = useState(false);
  const [flashOn, setFlashOn] = useState(false);

  useEffect(() => {
    pausedRef.current = paused;
    onCodeRef.current = onCode;
  });

  useEffect(() => {
    let cancelled = false;
    let scanner: QrScannerType | null = null;
    (async () => {
      try {
        // qr-scanner decodes in a web worker and uses Chrome's built-in
        // BarcodeDetector when the phone has it (MR-09).
        const { default: QrScanner } = await import("qr-scanner");
        if (cancelled || !videoRef.current) return;
        scanner = new QrScanner(
          videoRef.current,
          (r) => {
            if (!pausedRef.current && r.data) onCodeRef.current(r.data.trim());
          },
          { preferredCamera: "environment", maxScansPerSecond: 10, highlightScanRegion: true, returnDetailedScanResult: true }
        );
        await scanner.start();
        if (cancelled) return;
        scannerRef.current = scanner;
        setState("on");
        setHasFlash(await scanner.hasFlash());
      } catch (e) {
        if (cancelled) return;
        setState("error");
        setError(typeof e === "string" ? e : e instanceof Error ? e.message : "Camera not available");
      }
    })();
    return () => {
      cancelled = true;
      scanner?.destroy();
      scannerRef.current = null;
    };
  }, []);

  const toggleFlash = async () => {
    const s = scannerRef.current;
    if (!s) return;
    await s.toggleFlash();
    setFlashOn(s.isFlashOn());
  };

  return (
    <div>
      <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-ink">
        <video ref={videoRef} className="h-full w-full object-cover" playsInline muted />
        {state !== "on" && (
          <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-white">
            {state === "starting" ? "Starting camera…" : `Camera not available (${error}). Type the card code or search instead.`}
          </p>
        )}
      </div>
      <div className="mt-2 flex items-center justify-between">
        <p className="text-ink-2">Point at the QR card</p>
        {hasFlash && (
          <button type="button" onClick={toggleFlash} aria-pressed={flashOn} className="rounded-md border border-line px-3 py-1.5 text-sm font-medium">
            {flashOn ? "Light off" : "Light"}
          </button>
        )}
      </div>
    </div>
  );
}

function TypeCode({ onSubmit, disabled }: { onSubmit: (code: string) => void; disabled: boolean }) {
  const [code, setCode] = useState("");
  return (
    <form
      className="mt-3 flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (code.trim()) onSubmit(code);
        setCode("");
      }}
    >
      <label className="sr-only" htmlFor="card-code">
        Card code
      </label>
      <input
        id="card-code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        placeholder="Or type the card code"
        autoCapitalize="characters"
        autoComplete="off"
        className="min-w-0 flex-1 rounded-md border border-line bg-surface px-3.5 py-3 font-mono text-base uppercase focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
      />
      <button type="submit" disabled={disabled || !code.trim()} className="rounded-md bg-brand px-5 py-3 font-semibold text-white hover:bg-brand-hover disabled:opacity-50">
        Check
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Search fallback (MR-13)

type Row = Extract<LookupResult, { household: HouseholdSummary }>;

const ROW_BADGE: Record<Row["state"], { label: string; cls: string }> = {
  eligible: { label: "Eligible", cls: "bg-success-subtle text-success" },
  collected: { label: "Collected", cls: "bg-warning-subtle text-warning" },
  not_eligible: { label: "Not eligible", cls: "bg-danger-subtle text-danger" },
  merged: { label: "Replaced", cls: "bg-warning-subtle text-warning" },
  inactive: { label: "Inactive", cls: "bg-subtle text-ink-2" },
};

function Search({
  roundId,
  saved,
  onPick,
  onBack,
  busy,
}: {
  roundId: string;
  saved: OfflineRound | null;
  onPick: (h: HouseholdSummary) => void;
  onBack: () => void;
  busy: boolean;
}) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fromSaved, setFromSaved] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      let res: SearchResult | { status: 503; error: "offline" };
      let offline = false;
      try {
        res = await searchHouseholdsAction(roundId, q);
      } catch {
        offline = true;
        res = saved ? { status: 200, results: searchSaved(saved, q) } : { status: 503, error: "offline" };
      }
      if (mine !== seq.current) return; // a newer search is already on its way
      setFromSaved(offline);
      if (res.status === 200) {
        setRows(res.results);
        setError(null);
      } else {
        setRows(null);
        setError(
          res.error === "offline"
            ? "No signal, and this round's list isn't saved on this phone. Try again when the signal is back."
            : res.error === "round_not_open"
            ? "The round is not open any more."
            : res.error === "invalid_eligibility"
              ? "This round's rules can't be read. Ask the coordinator."
              : "Search failed. Try again."
        );
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query, roundId, saved]);

  const short = query.trim().length < 2;

  return (
    <section aria-label="Find household">
      <button type="button" onClick={onBack} className="mb-2 inline-flex items-center gap-1.5 text-sm text-ink-2 hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden />
        Back to camera
      </button>
      <h2 className="text-2xl font-semibold">Find household</h2>
      <label htmlFor="search" className="mt-2 block text-ink-2">
        Name, phone or card code
      </label>
      <input
        id="search"
        type="search"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
        className="mt-1 block w-full rounded-md border border-line bg-surface px-3.5 py-3 text-lg focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
      />
      <p className="mt-1 text-sm text-ink-2">Arabic and Latin spellings both work. A phone number finds the family but is never shown.</p>

      {error && <p className="mt-4 text-danger">{error}</p>}
      {!short && rows && rows.length === 0 && (
        <p className="mt-4 text-ink-2">
          {fromSaved
            ? "No household found on the saved list. Phone numbers aren't saved on the phone, so search by name or card code."
            : "No household found. Check the spelling or try the phone number."}
        </p>
      )}
      {!short && rows && rows.length > 0 && (
        <ul className="mt-4 flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.household.id}>
              <button type="button" disabled={busy} onClick={() => onPick(r.household)} className="flex w-full items-center justify-between gap-3 rounded-lg border border-line bg-surface px-4 py-3 text-left hover:border-line-strong disabled:opacity-60">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">
                    <bdi>{r.household.headName}</bdi>
                  </span>
                  <span className="block text-sm text-ink-2">
                    {r.household.area} · Card <span className="font-mono">{r.household.code}</span>
                  </span>
                </span>
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-sm font-medium ${ROW_BADGE[r.state].cls}`}>{ROW_BADGE[r.state].label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Result screens (MR-14)

function formatWhen(d: Date) {
  const date = new Date(d);
  const fmt = (x: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Beirut", ...o }).format(x);
  const today = fmt(date, { dateStyle: "short" }) === fmt(new Date(), { dateStyle: "short" });
  return `${today ? "Today" : fmt(date, { day: "numeric", month: "short" })}, ${fmt(date, { hour: "2-digit", minute: "2-digit" })}`;
}

function reasonText(result: Extract<LookupResult, { state: "not_eligible" }>, rules: Eligibility) {
  const h = result.household;
  switch (result.reason) {
    case "area":
      return `Area ${h.area} is not in this round.`;
    case "flags":
      return `This round is only for households with: ${(rules.flags ?? []).map((f) => FLAG_LABEL[f]).join(", ")}.`;
    case "household_size":
      return `${h.size} ${h.size === 1 ? "person" : "people"}; this round is for ${rules.minHouseholdSize} or more.`;
  }
}

function Banner({ tone, icon, title, line }: { tone: "green" | "red" | "orange" | "blue"; icon: string; title: string; line: string }) {
  const cls = { green: "bg-success", red: "bg-danger", orange: "bg-warning", blue: "bg-info" }[tone];
  return (
    <div role="alert" className={`${cls} rounded-lg px-5 py-8 text-center text-white`}>
      <span aria-hidden="true" className="mx-auto mb-3 grid size-16 place-items-center rounded-full bg-white/20 text-3xl">
        {icon}
      </span>
      <p className="text-[40px] font-bold leading-[48px]">{title}</p>
      <p className="mt-2 text-lg">{line}</p>
    </div>
  );
}

function Who({ h }: { h: HouseholdSummary }) {
  return (
    <div className="mt-4 rounded-lg border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[22px] font-semibold leading-[30px]">
          <bdi>{h.headName}</bdi>
        </p>
        <span className="mt-1 shrink-0 rounded-full bg-subtle px-2.5 py-0.5 font-mono text-xs text-ink-2">Card {h.code}</span>
      </div>
      <p className="mt-1 text-ink-2">
        {h.size} {h.size === 1 ? "person" : "people"} · {h.area}
      </p>
    </div>
  );
}

const bigButton = "w-full rounded-md px-4 py-4 text-xl font-semibold disabled:opacity-60";

function Result({
  round,
  result,
  fromSaved,
  getPoint,
  onRecorded,
  onReplace,
  onRelookup,
  onSavedOffline,
  queue,
  canVoid,
  onVoided,
  onNext,
  onSearch,
}: {
  round: Round;
  result: LookupResult;
  fromSaved: boolean;
  getPoint: () => string;
  onRecorded: (name: string) => void;
  onReplace: (r: LookupResult) => void;
  onRelookup: (code: string) => void;
  onSavedOffline: (name: string) => void;
  queue: OfflineQueue;
  canVoid: boolean;
  onVoided: (code: string) => void;
  onNext: () => void;
  onSearch: () => void;
}) {
  const nextButtons = (
    <div className="mt-auto grid gap-2 pt-6">
      <button type="button" onClick={onNext} className="w-full rounded-md bg-brand px-4 py-4 text-xl font-semibold text-white hover:bg-brand-hover">
        Next family
      </button>
      <button type="button" onClick={onSearch} className="w-full rounded-md border border-line-strong bg-surface px-4 py-3 text-lg font-semibold">
        Search
      </button>
    </div>
  );

  switch (result.state) {
    case "eligible":
      return (
        <Eligible
          round={round}
          household={result.household}
          getPoint={getPoint}
          onRecorded={onRecorded}
          onReplace={onReplace}
          onRelookup={onRelookup}
          onSavedOffline={onSavedOffline}
          queue={queue}
          onCancel={onNext}
        />
      );
    case "collected": {
      const e = result.existing;
      return (
        <section className="flex flex-1 flex-col">
          <Banner tone="orange" icon="!" title="Already collected" line="Do not hand over items again" />
          <Who h={result.household} />
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border border-line bg-surface p-4 text-base">
            <dt className="text-ink-2">When</dt>
            <dd className="font-medium">{formatWhen(e.at)}</dd>
            <dt className="text-ink-2">By</dt>
            <dd className="font-medium">{e.volunteer}</dd>
            {e.point && (
              <>
                <dt className="text-ink-2">Where</dt>
                <dd className="font-medium">{e.point}</dd>
              </>
            )}
            <dt className="text-ink-2">Collected by</dt>
            <dd className="font-medium">{e.proxy ? `${e.proxy.name} (${e.proxy.relation})` : "The household"}</dd>
          </dl>
          {canVoid && e.pickupId ? (
            <div className="mt-4">
              <VoidButton large pickupId={e.pickupId} roundId={round.id} householdName={result.household.headName} onVoided={() => onVoided(result.household.code)} />
            </div>
          ) : (
            <p className="mt-4 text-ink-2">If this was a mistake, ask the coordinator. Only a coordinator can cancel a pickup.</p>
          )}
          {nextButtons}
        </section>
      );
    }
    case "not_eligible":
      return (
        <section className="flex flex-1 flex-col">
          <Banner tone="red" icon="✕" title="Not eligible for this round" line="Do not hand over items" />
          <Who h={result.household} />
          <p className="mt-4 text-lg">
            <span className="text-ink-2">Reason: </span>
            {reasonText(result, round.eligibility)}
          </p>
          {nextButtons}
        </section>
      );
    case "merged":
      return (
        <section className="flex flex-1 flex-col">
          <Banner tone="orange" icon="!" title="This card was replaced" line="Search for the household's current record" />
          <Who h={result.household} />
          {nextButtons}
        </section>
      );
    case "inactive":
      return (
        <section className="flex flex-1 flex-col">
          <Banner tone="orange" icon="!" title="Household is not active" line="Do not hand over items. Ask the coordinator." />
          <Who h={result.household} />
          {nextButtons}
        </section>
      );
    case "not_found":
      return (
        <section className="flex flex-1 flex-col">
          {fromSaved ? (
            <Banner tone="orange" icon="!" title="Not on the saved list" line="Not eligible for this round, or not registered. Check again when the signal is back." />
          ) : (
            <Banner tone="orange" icon="!" title="Card not found" line="Search by name or phone instead" />
          )}
          {nextButtons}
        </section>
      );
    case "round_not_open":
      return (
        <section className="flex flex-1 flex-col">
          <Banner tone="orange" icon="!" title="Round is not open" line="Ask the coordinator to open it" />
          {nextButtons}
        </section>
      );
    case "invalid_eligibility":
      return (
        <section className="flex flex-1 flex-col">
          <Banner tone="red" icon="✕" title="Round rules can't be read" line="Do not hand over items. Ask the coordinator." />
          {nextButtons}
        </section>
      );
    case "round_not_found":
    case "forbidden":
      return (
        <section className="flex flex-1 flex-col">
          <Banner tone="orange" icon="!" title="Can't record pickups here" line="Go back to the round and try again" />
          {nextButtons}
        </section>
      );
  }
}

function Eligible({
  round,
  household,
  getPoint,
  onRecorded,
  onReplace,
  onRelookup,
  onSavedOffline,
  queue,
  onCancel,
}: {
  round: Round;
  household: HouseholdSummary;
  getPoint: () => string;
  onRecorded: (name: string) => void;
  onReplace: (r: LookupResult) => void;
  onRelookup: (code: string) => void;
  onSavedOffline: (name: string) => void;
  queue: OfflineQueue;
  onCancel: () => void;
}) {
  // One id per hand-over (MR-19): if the answer is lost and the pickup goes to
  // the offline queue, the server still records it only once.
  const [clientId] = useState(() => crypto.randomUUID());
  const [useProxy, setUseProxy] = useState(false);
  const [proxy, setProxy] = useState<Proxy>({ name: "", relation: "", idOrNote: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const proxyComplete = !!(proxy.name.trim() && proxy.relation.trim() && proxy.idOrNote.trim());

  const confirm = () => {
    if (useProxy && !proxyComplete) {
      setError("Fill in the name, relation and ID number or a note for the person collecting.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const point = getPoint().trim() || null;
      const proxyGiven = useProxy ? proxy : null;
      let res: PickupResult;
      try {
        res = await recordPickupAction({ roundId: round.id, householdCode: household.code, point, proxy: proxyGiven, clientId, deviceId: getDeviceId() });
      } catch {
        // No signal (MR-19): keep the pickup on the phone and send it later.
        try {
          await queue.add({
            clientId,
            roundId: round.id,
            householdCode: household.code,
            householdName: household.headName,
            recordedAt: new Date().toISOString(),
            point,
            proxy: proxyGiven,
          });
        } catch {
          return setError("No signal, and this phone couldn't save the pickup. Do not hand over yet: try again in a moment.");
        }
        await markCollected(round.id, household.code, { point, proxy: proxyGiven }, "You (not yet synced)").catch(() => {});
        return onSavedOffline(household.headName);
      }
      switch (res.status) {
        case 201:
          await markCollected(round.id, household.code, { point, proxy: proxyGiven }).catch(() => {});
          return onRecorded(household.headName);
        case 409:
          // Someone else confirmed this family a moment ago: show their pickup.
          return onRelookup(household.code);
        case 400:
          return setError("Fill in the name, relation and ID number or a note for the person collecting.");
        case 404:
          return onReplace(res.error === "household_not_found" ? { state: "not_found" } : { state: "round_not_found" });
        case 403:
          return onReplace({ state: "forbidden" });
        case 422:
          if (res.error === "not_eligible") return onReplace({ state: "not_eligible", household, reason: res.reason });
          if (res.error === "household_merged") return onReplace({ state: "merged", household });
          if (res.error === "household_inactive") return onReplace({ state: "inactive", household });
          if (res.error === "invalid_eligibility") return onReplace({ state: "invalid_eligibility" });
          return onReplace({ state: "round_not_open" });
      }
    });
  };

  const field = "mt-1 block w-full rounded-md border border-line bg-surface px-3.5 py-3 text-base focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20";

  return (
    <section className="flex flex-1 flex-col">
      <Banner tone="green" icon="✓" title="Eligible" line="Hand over the items below" />
      <Who h={household} />

      <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface text-xl">
        <li className="px-4 py-2.5 text-base font-medium">Give these items</li>
        {round.items.map((i) => (
          <li key={i.name} className="flex justify-between px-4 py-3">
            <span>{i.name}</span>
            <span className="font-bold tabular-nums">× {i.quantity}</span>
          </li>
        ))}
      </ul>

      <label className="mt-4 flex items-center gap-3 text-lg">
        <input type="checkbox" checked={useProxy} onChange={(e) => setUseProxy(e.target.checked)} className="size-5 accent-brand" />
        Collected by someone else?
      </label>
      {useProxy && (
        <fieldset className="mt-2 grid gap-3 rounded-lg border border-line bg-surface p-4">
          <legend className="px-1 text-sm text-ink-2">Person collecting (all required)</legend>
          <label className="text-sm font-medium">
            Name
            <input value={proxy.name} onChange={(e) => setProxy({ ...proxy, name: e.target.value })} maxLength={100} className={field} />
          </label>
          <label className="text-sm font-medium">
            Relation to the household
            <input value={proxy.relation} onChange={(e) => setProxy({ ...proxy, relation: e.target.value })} maxLength={50} placeholder="e.g. son, neighbour" className={field} />
          </label>
          <label className="text-sm font-medium">
            ID number or a note
            <input value={proxy.idOrNote} onChange={(e) => setProxy({ ...proxy, idOrNote: e.target.value })} maxLength={200} className={field} />
          </label>
        </fieldset>
      )}

      {error && (
        <p role="alert" className="mt-3 font-medium text-danger">
          {error}
        </p>
      )}

      <div className="mt-auto grid gap-2 pt-6">
        <button type="button" onClick={confirm} disabled={pending} className={`${bigButton} bg-brand text-white hover:bg-brand-hover`}>
          {pending ? "Recording…" : "✓ Confirm handed over"}
        </button>
        <button type="button" onClick={onCancel} disabled={pending} className="w-full rounded-md border border-line-strong bg-surface px-4 py-3 text-lg font-semibold">
          Cancel
        </button>
      </div>
    </section>
  );
}
