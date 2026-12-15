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

export { PageHeader } from "../ui";

export const inputClass =
  "w-full rounded-md border border-line bg-surface px-3.5 py-3 text-base font-normal text-ink placeholder:text-muted focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-subtle";
export const labelClass = "flex flex-col gap-1.5 text-sm font-medium text-ink";
export const primaryButton =
  "flex w-full items-center justify-center gap-2 rounded-md bg-brand px-4 py-4 text-center text-lg font-semibold text-white hover:bg-brand-hover disabled:bg-line disabled:text-muted";
export const ghostButton =
  "flex w-full items-center justify-center gap-2 rounded-md border border-line-strong bg-surface px-4 py-4 text-center text-lg font-semibold text-ink hover:bg-subtle";
