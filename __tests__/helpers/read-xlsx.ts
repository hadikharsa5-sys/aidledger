import { crc32, inflateRawSync } from "node:zlib";

// Reads back the .xlsx files lib/xlsx.ts writes, for tests (MH-14): unzips
// them (checking every file's CRC) and turns each sheet into rows of cells.
// Written separately from the writer so the tests don't check it against itself.

export type ReadCell = string | number | null;

export function unzip(buf: Buffer): Map<string, Buffer> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("not a zip file");
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad central directory");
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const packedSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const packed = buf.subarray(start, start + packedSize);
    const data = method === 8 ? inflateRawSync(packed) : Buffer.from(packed);
    if (crc32(data) !== crc) throw new Error(`CRC mismatch in ${name}`);
    files.set(name, data);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const unescape = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function columnIndex(letters: string): number {
  return [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}

/** Every sheet by name, as rows of cells (null where a cell is empty). */
export function readXlsx(buf: Buffer): { files: Map<string, string>; sheets: Record<string, ReadCell[][]> } {
  const raw = unzip(buf);
  const files = new Map([...raw].map(([k, v]) => [k, v.toString("utf8")]));
  const workbook = files.get("xl/workbook.xml") ?? "";
  const names = [...workbook.matchAll(/<sheet name="([^"]*)" sheetId="(\d+)"/g)].map((m) => unescape(m[1]));
  const sheets: Record<string, ReadCell[][]> = {};
  names.forEach((name, i) => {
    const xml = files.get(`xl/worksheets/sheet${i + 1}.xml`) ?? "";
    const rows: ReadCell[][] = [];
    for (const row of xml.matchAll(/<row r="(\d+)"[^>]*>(.*?)<\/row>/g)) {
      const cells: ReadCell[] = [];
      for (const c of row[2].matchAll(/<c r="([A-Z]+)\d+"([^>]*)>(.*?)<\/c>/g)) {
        const value = c[2].includes('t="inlineStr"')
          ? unescape(/<t[^>]*>([\s\S]*?)<\/t>/.exec(c[3])?.[1] ?? "")
          : Number(/<v>(.*?)<\/v>/.exec(c[3])?.[1]);
        cells[columnIndex(c[1])] = value;
      }
      rows[Number(row[1]) - 1] = Array.from(cells, (v) => v ?? null);
    }
    sheets[name] = Array.from(rows, (r) => r ?? []);
  });
  return { files, sheets };
}
