import Link from "next/link";
import type { AgeBand, Sex, VulnerabilityFlag } from "@/generated/prisma/client";

export const SEX_LABEL: Record<Sex, string> = { MALE: "Male", FEMALE: "Female" };

export const AGE_BAND_LABEL: Record<AgeBand, string> = {
  AGE_0_4: "0–4",
  AGE_5_17: "5–17",
  AGE_18_39: "18–39",
  AGE_40_59: "40–59",
  AGE_60_PLUS: "60+",
};

export const RELATION_LABEL: Record<string, string> = {
  head: "Head",
  spouse: "Spouse",
  child: "Child",
  parent: "Parent",
  sibling: "Sibling",
  other: "Other",
};

export const FLAG_LABEL: Record<VulnerabilityFlag, string> = {
  LARGE_FAMILY: "Large family",
  DISPLACED: "Displaced",
  ELDERLY: "Elderly",
  DISABILITY: "Disability",
  SINGLE_PARENT: "Single parent",
  CHRONIC_ILLNESS: "Chronic illness",
  OTHER: "Other",
};

export function formatDateTime(d: Date) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Beirut",
  }).format(d);
}

export function PageHeader({ title, subtitle, back }: { title: string; subtitle?: string; back?: { href: string; label: string } }) {
  return (
    <div className="mb-5">
      {back && (
        <Link href={back.href} className="text-sm text-zinc-600 hover:underline">
          ← {back.label}
        </Link>
      )}
      <h1 className="mt-1 text-2xl font-semibold">{title}</h1>
      {subtitle && <p className="text-sm text-zinc-600">{subtitle}</p>}
    </div>
  );
}

export const inputClass = "w-full rounded-lg border-2 border-zinc-300 px-3 py-2.5 text-base font-normal";
export const labelClass = "flex flex-col gap-1 text-sm font-semibold";
export const primaryButton = "block w-full rounded-xl bg-[#14508a] px-4 py-4 text-center text-lg font-extrabold text-white disabled:bg-zinc-300 disabled:text-zinc-600";
export const okButton = "block w-full rounded-xl bg-[#0b6b34] px-4 py-4 text-center text-lg font-extrabold text-white disabled:bg-zinc-300 disabled:text-zinc-600";
export const ghostButton = "block w-full rounded-xl border-[3px] border-zinc-900 bg-white px-4 py-3 text-center text-base font-bold";
