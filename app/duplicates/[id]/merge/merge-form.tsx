"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import type { ReviewState } from "../../actions";
import { formatDateTime, ghostButton, primaryButton } from "../../../households/ui";

type Option = { id: string; title: string; name: string; detail: string; code: string };

export function MergeForm({
  action,
  options,
  suggested,
  backHref,
}: {
  action: (prev: ReviewState, formData: FormData) => Promise<ReviewState>;
  options: Option[];
  suggested: string;
  backHref: string;
}) {
  const [state, dispatch, pending] = useActionState(action, undefined);
  const [survivor, setSurvivor] = useState(suggested);
  const keep = options.find((o) => o.id === survivor)!;
  const other = options.find((o) => o.id !== survivor)!;

  if (state?.blocked) {
    return (
      <div>
        <div role="alert" className="mb-5 rounded-lg bg-danger px-5 py-6 text-white">
          <div className="mb-3 grid size-14 place-items-center rounded-full bg-white/20">
            <X className="size-8" aria-hidden />
          </div>
          <h2 className="text-2xl font-bold">Can&apos;t merge yet</h2>
          <p className="mt-1 text-lg">Both records collected in the same round</p>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          {state.blocked.map((r) => (
            <div key={r.roundId} className="contents">
              <dt className="text-ink-2">Round</dt>
              <dd className="font-bold">{r.round}</dd>
              <dt className="text-ink-2">{keep.code}</dt>
              <dd className="font-bold">Collected {formatDateTime(new Date(r.survivorAt))}</dd>
              <dt className="text-ink-2">{other.code}</dt>
              <dd className="font-bold">Collected {formatDateTime(new Date(r.mergedAt))}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-ink-2">
          This family may have received aid twice. Check with the volunteers, decide what to do, then void one pickup from the round page. You can merge after that.
        </p>
        <div className="mt-5 flex flex-col gap-2">
          {state.blocked.map((r) => (
            <Link key={r.roundId} href={`/rounds/${r.roundId}`} className={primaryButton}>
              Open {r.round}
            </Link>
          ))}
          <Link href={backHref} className={ghostButton}>
            Back to the pair
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form action={dispatch} className="flex flex-col gap-3">
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="sr-only">Record to keep</legend>
        {options.map((o) => (
          <label key={o.id} className={`flex cursor-pointer gap-3 rounded-lg border-2 bg-surface p-4 ${survivor === o.id ? "border-brand" : "border-line"}`}>
            <input type="radio" name="survivorId" value={o.id} checked={survivor === o.id} onChange={() => setSurvivor(o.id)} className="mt-1 size-5 accent-brand" />
            <span>
              <b className="block">{o.title}</b>
              <bdi className="block">{o.name}</bdi>
              <small className="text-ink-2">{o.detail}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="rounded-md bg-info-subtle px-4 py-3 text-sm leading-relaxed text-info">
        Moving to {keep.code}: members it doesn&apos;t already have, consent records and pickup history.
        <br />
        Card <b>{other.code}</b> will open {keep.code}, so it can&apos;t be used to collect twice.
      </p>
      <p className="text-sm text-ink-2">A merge can&apos;t be undone from this screen. It&apos;s logged with your name and the time.</p>
      {state?.error && (
        <p role="alert" className="rounded-md bg-danger-subtle px-4 py-3 text-sm font-medium text-danger">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className={primaryButton}>
        {pending ? "Merging…" : `Merge into ${keep.code}`}
      </button>
    </form>
  );
}
