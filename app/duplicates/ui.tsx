import type { Reason } from "@/lib/duplicates";

export function ScoreBadge({ score }: { score: number }) {
  const high = score >= 0.8;
  return (
    <span className={`whitespace-nowrap rounded-lg px-2 py-1 text-sm font-black ${high ? "bg-[#fbe7e5] text-[#a3150c]" : "bg-[#fbeee2] text-[#8a3a0b]"}`}>
      {score.toFixed(2)}
    </span>
  );
}

export function ReasonChips({ reasons }: { reasons: Reason[] }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {reasons.map((r) => (
        <span key={r.code} className="rounded-md border border-zinc-300 px-2 py-0.5 text-xs font-bold text-zinc-700">
          {r.label}
        </span>
      ))}
    </div>
  );
}
