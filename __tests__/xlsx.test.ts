// @vitest-environment node
// MH-14: the small .xlsx writer. Files are read back with a separate reader
// (helpers/read-xlsx.ts), which also checks every zip entry's CRC.
import { describe, expect, it } from "vitest";
import { buildXlsx, columnName, xmlEscape } from "@/lib/xlsx";
import { readXlsx } from "./helpers/read-xlsx";

describe("buildXlsx", () => {
  it("names columns like Excel does", () => {
    expect([0, 1, 25, 26, 27, 51, 52, 701, 702].map(columnName)).toEqual(["A", "B", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
  });

  it("escapes XML and drops characters XML can't hold", () => {
    expect(xmlEscape(`a < b & "c" > d\u0001`)).toBe("a &lt; b &amp; &quot;c&quot; &gt; d");
  });

  it("writes text, numbers and empty cells that read back the same, Arabic included", () => {
    const file = buildXlsx([
      {
        name: "Summary",
        rows: [
          { cells: ["Area", "Expected"], bold: true },
          { cells: ["طرابلس - التبانة", 12] },
          { cells: ["Mina", 0] },
          { cells: [null, 3.5, "<b>&</b>"] },
        ],
        widths: [30, 12],
      },
      { name: "Receipts", rows: [{ cells: ["AL-0001", "2026-12-15 14:05"] }] },
    ]);
    const { sheets, files } = readXlsx(file);
    expect(Object.keys(sheets)).toEqual(["Summary", "Receipts"]);
    expect(sheets.Summary).toEqual([
      ["Area", "Expected"],
      ["طرابلس - التبانة", 12],
      ["Mina", 0],
      [null, 3.5, "<b>&</b>"],
    ]);
    expect(sheets.Receipts).toEqual([["AL-0001", "2026-12-15 14:05"]]);
    // UTF-8 throughout, and the header row is bold (style 1).
    expect(files.get("xl/worksheets/sheet1.xml")).toContain('encoding="UTF-8"');
    expect(files.get("xl/worksheets/sheet1.xml")).toMatch(/<c r="A1" s="1" t="inlineStr">/);
    expect(files.get("[Content_Types].xml")).toContain("/xl/worksheets/sheet2.xml");
  });

  it("stores text that looks like a formula as text, never as a formula", () => {
    const { sheets, files } = readXlsx(buildXlsx([{ name: "S", rows: [{ cells: ["=HYPERLINK(\"http://x\")", "+1", "-2", "@A1"] }] }]));
    expect(sheets.S[0]).toEqual(['=HYPERLINK("http://x")', "+1", "-2", "@A1"]);
    expect(files.get("xl/worksheets/sheet1.xml")).not.toContain("<f>");
  });

  it("makes sheet names Excel accepts", () => {
    const { sheets } = readXlsx(
      buildXlsx([
        { name: "a/b:c?*[d]", rows: [] },
        { name: "x".repeat(40), rows: [] },
        { name: "x".repeat(40), rows: [] },
      ])
    );
    const names = Object.keys(sheets);
    expect(names[0]).toBe("a b c   d");
    expect(names.every((n) => n.length <= 31)).toBe(true);
    expect(new Set(names).size).toBe(3);
  });

  it("refuses a workbook with no sheets", () => {
    expect(() => buildXlsx([])).toThrow();
  });
});
