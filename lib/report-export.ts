import type { VulnerabilityFlag } from "@/generated/prisma/client";
import type { ReportFlag, RoundReport } from "@/lib/round-report";
import { buildXlsx, type Row } from "@/lib/xlsx";

// MH-14: the round report as an Excel file, with the same numbers as the
// report page (both come from getRoundReport, MH-13).
//
// - "Summary" sheet: counts only (households, items, by area, by vulnerability).
// - "Receipts" sheet: one line per pickup, identified by the household code.
// No household or member names, phones, or proxy names or ID numbers: the
// report doesn't carry them, so the file can't either. Volunteer names are
// left out too, since the file can go to donors (the page still shows them).

export const FLAG_NAME: Record<ReportFlag, string> = {
  ELDERLY: "Elderly",
  DISABILITY: "Disability",
  SINGLE_PARENT: "Single parent",
  CHRONIC_ILLNESS: "Chronic illness",
  DISPLACED: "Displaced",
  LARGE_FAMILY: "Large family",
  OTHER: "Other",
  NONE: "No flag",
} satisfies Record<VulnerabilityFlag | "NONE", string>;

const STATUS_NAME = { DRAFT: "Draft", OPEN: "Open", CLOSED: "Closed" } as const;

/** "2026-12-15 14:05", Beirut time: the same clock the volunteers use. */
export function beirutDateTime(d: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Beirut",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

const beirutDate = (d: Date) => beirutDateTime(d).slice(0, 10);

export function collectorText(c: RoundReport["receipts"][number]["collector"]): string {
  return c.type === "self" ? "Household" : `Proxy (${c.relation || "relation not given"})`;
}

export function reportWorkbook(report: RoundReport, generatedAt = new Date()): Buffer {
  const { round, totals } = report;
  const blank: Row = { cells: [] };
  const summary: Row[] = [
    { cells: ["Round report"], bold: true },
    { cells: ["Round", round.name] },
    { cells: ["Date", beirutDate(round.date)] },
    { cells: ["Location", round.location] },
    { cells: ["Status", STATUS_NAME[round.status]] },
    { cells: ["Exported", beirutDateTime(generatedAt)] },
    blank,
    { cells: ["Households"], bold: true },
    { cells: ["Expected", totals.expected] },
    { cells: ["Reached", totals.reached] },
    { cells: ["Reached, of those expected", totals.reachedExpected] },
    blank,
    { cells: ["Items handed out", "Quantity"], bold: true },
    ...report.items.map((i): Row => ({ cells: [i.name, i.quantity] })),
    blank,
    { cells: ["Area", "Expected", "Reached"], bold: true },
    ...report.byArea.map((a): Row => ({ cells: [a.area, a.expected, a.reached] })),
    blank,
    { cells: ["Vulnerability", "Expected", "Reached"], bold: true },
    ...report.byVulnerability.map((v): Row => ({ cells: [FLAG_NAME[v.flag], v.expected, v.reached] })),
    { cells: ["A household with more than one flag is counted under each of them."] },
  ];
  const receipts: Row[] = [
    { cells: ["Household code", "Date and time (Beirut)", "Collected by", "Point"], bold: true },
    ...report.receipts.map(
      (r): Row => ({ cells: [r.householdCode, beirutDateTime(r.recordedAt), collectorText(r.collector), r.point] })
    ),
  ];
  return buildXlsx([
    { name: "Summary", rows: summary, widths: [34, 14, 14] },
    { name: "Receipts", rows: receipts, widths: [22, 22, 28, 16] },
  ]);
}

/** A safe file name, e.g. round-report-winter-kits-2026-12-15.xlsx (Latin letters only; Arabic names fall back to the date). */
export function reportFileName(report: RoundReport): string {
  const slug = report.round.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `round-report-${slug ? `${slug}-` : ""}${beirutDate(report.round.date)}.xlsx`;
}
