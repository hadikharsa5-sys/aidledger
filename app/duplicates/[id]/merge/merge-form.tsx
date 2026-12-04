"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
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
        <div role="alert" className="-mx-4 mb-4 bg-[#a3150c] px-4 py-6 text-white">
          <div className="mb-2 grid size-14 place-items-center rounded-full bg-white text-3xl font-black text-[#a3150c]">✕</div>
          <h2 className="text-2xl font-extrabold">Can&apos;t merge yet</h2>
          <p className="mt-1 text-lg">Both records collected in the same round</p>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          {state.blocked.map((r) => (
            <div key={r.roundId} className="contents">
              <dt className="text-zinc-600">Round</dt>
              <dd className="font-bold">{r.round}</dd>
              <dt className="text-zinc-600">{keep.code}</dt>
              <dd className="font-bold">Collected {formatDateTime(new Date(r.survivorAt))}</dd>
              <dt className="text-zinc-600">{other.code}</dt>
              <dd className="font-bold">Collected {formatDateTime(new Date(r.mergedAt))}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-zinc-700">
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
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Record to keep</legend>
        {options.map((o) => (
          <label key={o.id} className={`flex cursor-pointer gap-3 rounded-xl border-2 p-3 ${survivor === o.id ? "border-[3px] border-[#14508a] bg-[#eef3f9]" : "border-zinc-300"}`}>
            <input type="radio" name="survivorId" value={o.id} checked={survivor === o.id} onChange={() => setSurvivor(o.id)} className="mt-1 size-5" />
            <span>
              <b className="block">{o.title}</b>
              <bdi className="block">{o.name}</bdi>
              <small className="text-zinc-600">{o.detail}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="rounded-lg bg-[#eef3f9] p-3 text-sm leading-relaxed">
        Moving to {keep.code}: members it doesn&apos;t already have, consent records and pickup history.
        <br />
        Card <b>{other.code}</b> will open {keep.code}, so it can&apos;t be used to collect twice.
      </p>
      <p className="text-sm text-zinc-600">A merge can&apos;t be undone from this screen. It&apos;s logged with your name and the time.</p>
      {state?.error && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className={primaryButton}>
        {pending ? "Merging…" : `Merge into ${keep.code}`}
      </button>
    </form>
  );
}
