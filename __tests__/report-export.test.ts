// @vitest-environment node
// MH-14: the round report as an Excel file. The file is read back with a
// separate reader and compared with the report (the page shows the same
// object), and searched for every piece of personal data the fixture holds.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db";
import { reportFileName, reportWorkbook } from "@/lib/report-export";
import { getRoundReport, type RoundReport } from "@/lib/round-report";
import { makeHousehold, makeOrganisation, makeRound, makeUser } from "./helpers/factory";
import { readXlsx, type ReadCell } from "./helpers/read-xlsx";

const TEST_DB = process.env.TEST_DATABASE_URL;

// Synthetic personal data that must never reach the file.
const PERSONAL = {
  heads: ["فاطمة الحسن", "Rami Khoury Export"],
  members: ["ليلى الحسن", "Jad Khoury Export"],
  phones: ["+96170123456", "03 987 654", "96103987654"],
  addresses: ["بناية النور، الطابق الثاني", "Street 7 Export"],
  notes: ["ملاحظة خاصة", "private note export"],
  proxy: ["Hiba Proxy Export", "ID-778899"],
};

describe.skipIf(!TEST_DB)("report Excel export", () => {
  let db: PrismaClient;
  let report: RoundReport;
  let sheets: Record<string, ReadCell[][]>;
  let xml: string;

  beforeAll(async () => {
    db = createPrismaClient(TEST_DB);
    const orgId = (await makeOrganisation(db)).id;
    const vol = await makeUser(db, orgId, "VOLUNTEER", "Volunteer Export");
    const coordinator = await makeUser(db, orgId, "COORDINATOR");
    const round = await makeRound(db, {
      organisationId: orgId,
      createdById: coordinator.id,
      eligibility: { areas: ["التبانة", "Mina Export"] },
      items: [
        { name: "حصة غذائية", qty: 1 },
        { name: "Hygiene kit", qty: 2 },
      ],
    });
    const itemsGiven = [
      { name: "حصة غذائية", quantity: 1 },
      { name: "Hygiene kit", quantity: 2 },
    ];

    const a = await makeHousehold(db, { organisationId: orgId, registeredById: vol.id, area: "التبانة", flags: ["ELDERLY"] });
    const b = await makeHousehold(db, { organisationId: orgId, registeredById: vol.id, area: "Mina Export" });
    await makeHousehold(db, { organisationId: orgId, registeredById: vol.id, area: "التبانة" }); // expected, never came
    for (const [i, h] of [a, b].entries()) {
      await db.household.update({
        where: { id: h.id },
        data: {
          headName: PERSONAL.heads[i],
          phone: PERSONAL.phones[i + 1],
          phoneNormalized: PERSONAL.phones[0].replace(/\d$/, String(i)),
          address: PERSONAL.addresses[i],
          notes: PERSONAL.notes[i],
        },
      });
      await db.member.updateMany({ where: { householdId: h.id }, data: { name: PERSONAL.members[i] } });
    }
    await db.pickup.create({ data: { roundId: round.id, householdId: a.id, volunteerId: vol.id, itemsGiven, point: "طاولة 1" } });
    await db.pickup.create({
      data: {
        roundId: round.id,
        householdId: b.id,
        volunteerId: vol.id,
        itemsGiven,
        proxyName: PERSONAL.proxy[0],
        proxyRelation: "neighbour",
        proxyIdOrNote: PERSONAL.proxy[1],
      },
    });

    const res = await getRoundReport(db, { userId: coordinator.id, role: "COORDINATOR", organisationId: orgId }, round.id);
    if (res.status !== 200) throw new Error(JSON.stringify(res));
    report = res.report;
    const read = readXlsx(reportWorkbook(report));
    sheets = read.sheets;
    xml = [...read.files.values()].join("\n");
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  /** The number next to a label in the Summary sheet's first column. */
  const summaryRow = (label: string, from = 0) => {
    const i = sheets.Summary.findIndex((r, n) => n >= from && r[0] === label);
    expect(i, `row "${label}"`).toBeGreaterThanOrEqual(0);
    return sheets.Summary[i];
  };

  it("has a Summary and a Receipts sheet", () => {
    expect(Object.keys(sheets)).toEqual(["Summary", "Receipts"]);
  });

  it("has the same totals as the report", () => {
    expect(report.totals).toEqual({ expected: 3, reached: 2, reachedExpected: 2 }); // hand-counted from the fixture
    expect(summaryRow("Expected")[1]).toBe(report.totals.expected);
    expect(summaryRow("Reached")[1]).toBe(report.totals.reached);
    expect(summaryRow("Reached, of those expected")[1]).toBe(report.totals.reachedExpected);
  });

  it("has the same items, areas and vulnerability rows as the report, Arabic intact", () => {
    for (const item of report.items) expect(summaryRow(item.name)[1]).toBe(item.quantity);
    expect(summaryRow("حصة غذائية")[1]).toBe(2);
    const areaHeader = sheets.Summary.findIndex((r) => r[0] === "Area");
    for (const a of report.byArea) expect(summaryRow(a.area, areaHeader).slice(1)).toEqual([a.expected, a.reached]);
    expect(summaryRow("التبانة", areaHeader).slice(1)).toEqual([2, 1]);
    expect(summaryRow("Elderly").slice(1)).toEqual([1, 1]);
    expect(summaryRow("No flag").slice(1)).toEqual([2, 1]);
  });

  it("logs one receipt per pickup by household code, with a proxy shown only by relation", () => {
    const [header, ...rows] = sheets.Receipts;
    expect(header).toEqual(["Household code", "Date and time (Beirut)", "Collected by", "Point"]);
    expect(rows.map((r) => r[0])).toEqual(report.receipts.map((r) => r.householdCode));
    expect(rows.map((r) => r[2]).sort()).toEqual(["Household", "Proxy (neighbour)"]);
    expect(rows.some((r) => r[3] === "طاولة 1")).toBe(true);
    expect(rows.every((r) => /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(String(r[1])))).toBe(true);
  });

  it("contains no names, phones, addresses, notes or proxy details of the families", () => {
    for (const value of Object.values(PERSONAL).flat()) expect(xml, value).not.toContain(value);
    // Nor the volunteers' names: the file can go to donors.
    expect(xml).not.toContain("Volunteer Export");
    // Phone numbers in any spacing.
    expect(xml.replace(/\s/g, "")).not.toMatch(/7012345|987654/);
  });

  it("names the file after the round and its date", () => {
    expect(reportFileName(report)).toMatch(/^round-report-winter-kits-december-\d{4}-\d\d-\d\d\.xlsx$/);
  });
});
