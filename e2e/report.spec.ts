// MH-14: the round report page and its Excel download, through the real app.
import { readFile } from "node:fs/promises";
import { readXlsx } from "../__tests__/helpers/read-xlsx";
import { query } from "./db";
import { DEMO_USERS, expect, test } from "./fixtures";

let roundId: string;
let headNames: string[];

test.beforeAll(async () => {
  const [round] = await query<{ id: string }>(
    `INSERT INTO "Round" (id, "organisationId", name, date, location, status, eligibility, "createdById")
     SELECT gen_random_uuid()::text, u."organisationId", 'E2E report round', now(), 'Hall', 'OPEN', '{}'::jsonb, u.id
       FROM "User" u WHERE u.email = $1
     RETURNING id`,
    [DEMO_USERS.COORDINATOR.email]
  );
  roundId = round.id;
  // Three families collect; the second through a neighbour.
  const families = await query<{ id: string; headName: string }>(
    `SELECT h.id, h."headName" FROM "Household" h JOIN "Round" r ON r."organisationId" = h."organisationId"
      WHERE r.id = $1 AND h.status = 'ACTIVE' ORDER BY h.code LIMIT 3`,
    [roundId]
  );
  headNames = families.map((f) => f.headName);
  for (const [i, f] of families.entries()) {
    await query(
      `INSERT INTO "Pickup" (id, "roundId", "householdId", "volunteerId", "itemsGiven", "proxyName", "proxyRelation", "proxyIdOrNote")
       SELECT gen_random_uuid()::text, $1, $2, u.id, '[{"name":"حصة غذائية","quantity":1}]'::jsonb, $3, $4, $5
         FROM "User" u WHERE u.email = $6`,
      [roundId, f.id, i === 1 ? "E2E Proxy Person" : null, i === 1 ? "neighbour" : null, i === 1 ? "ID 4455" : null, DEMO_USERS.VOLUNTEER.email]
    );
  }
});

test.afterAll(async () => {
  await query(`DELETE FROM "Pickup" WHERE "roundId" = $1`, [roundId]);
  await query(`DELETE FROM "Round" WHERE id = $1`, [roundId]);
});

test("a coordinator opens the report and downloads an Excel file with the same totals and no names", async ({ page, loginAs }) => {
  await loginAs("COORDINATOR");
  await page.goto(`/rounds/${roundId}`);
  await page.getByRole("link", { name: "Report", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Report: E2E report round" })).toBeVisible();

  const onPage = {
    expected: Number(await page.getByTestId("total-expected").textContent()),
    reached: Number(await page.getByTestId("total-reached").textContent()),
    reachedExpected: Number(await page.getByTestId("total-reached-expected").textContent()),
  };
  expect(onPage.reached).toBe(3);
  expect(onPage.expected).toBeGreaterThan(0);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download Excel" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^round-report-e2e-report-round-\d{4}-\d\d-\d\d\.xlsx$/);
  const { sheets, files } = readXlsx(await readFile(await download.path()));

  const value = (label: string) => sheets.Summary.find((r) => r[0] === label)?.[1];
  expect({ expected: value("Expected"), reached: value("Reached"), reachedExpected: value("Reached, of those expected") }).toEqual(onPage);
  expect(value("حصة غذائية")).toBe(3);
  expect(sheets.Receipts).toHaveLength(4); // header + 3 pickups
  expect(sheets.Receipts.slice(1).map((r) => r[3]).sort()).toEqual(["Household", "Household", "Proxy (neighbour)"]);

  const xml = [...files.values()].join("\n");
  for (const name of [...headNames, "E2E Proxy Person", "ID 4455"]) expect(xml, name).not.toContain(name);
});

test("a volunteer gets no report: no button, and the download is refused", async ({ page, loginAs }) => {
  await loginAs("VOLUNTEER");
  await page.goto(`/rounds/${roundId}`);
  await expect(page.getByRole("heading", { name: "E2E report round" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Report", exact: true })).toHaveCount(0);

  const res = await page.request.get(`/api/rounds/${roundId}/report`);
  expect(res.status()).toBe(403);
  await page.goto(`/rounds/${roundId}/report`);
  await expect(page.getByText("Only managers, coordinators and admins can see reports.")).toBeVisible();
});

test("the download needs a signed-in user", async ({ request }) => {
  // The auth proxy sends anyone signed out to the login page before the route runs.
  const res = await request.get(`/api/rounds/${roundId}/report`, { maxRedirects: 0 });
  expect(res.status()).toBeGreaterThanOrEqual(300);
  expect(res.status()).toBeLessThan(400);
  expect(res.headers()["location"]).toContain("/login");
  expect(res.headers()["content-type"] ?? "").not.toContain("spreadsheet");
});
