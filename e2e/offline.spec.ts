// HK-23: the pickup screen opens and checks cards with no signal, from the
// round's list kept on the phone, and logging out wipes that list.
import { query } from "./db";
import { DEMO_USERS, expect, test } from "./fixtures";

let roundId: string;
let family: { code: string; headName: string };

test.beforeAll(async () => {
  const [round] = await query<{ id: string }>(
    `INSERT INTO "Round" (id, "organisationId", name, date, location, status, eligibility, "createdById")
     SELECT gen_random_uuid()::text, u."organisationId", 'E2E offline round', now(), 'Hall', 'OPEN', '{}'::jsonb, u.id
       FROM "User" u WHERE u.email = $1
     RETURNING id`,
    [DEMO_USERS.COORDINATOR.email]
  );
  roundId = round.id;
  [family] = await query<{ code: string; headName: string }>(
    `SELECT h.code, h."headName" FROM "Household" h
       JOIN "Round" r ON r."organisationId" = h."organisationId"
      WHERE r.id = $1 AND h.status = 'ACTIVE' AND h."headName" ~ '^[A-Za-z ]+$'
      ORDER BY h.code LIMIT 1`,
    [roundId]
  );
});

test.afterAll(async () => {
  await query(`DELETE FROM "Round" WHERE id = $1`, [roundId]);
});

test("the pickup screen works without signal, and logging out clears the phone", async ({ page, context, loginAs }) => {
  await loginAs("VOLUNTEER");
  await page.goto(`/rounds/${roundId}/scan`);
  await expect(page.getByText(/Ready for no signal: \d+ families saved/)).toBeVisible();
  // The service worker keeps the page in the background.
  await expect
    .poll(() => page.evaluate((path) => caches.match(path).then(Boolean), `/rounds/${roundId}/scan`))
    .toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "E2E offline round" })).toBeVisible();
  await expect(page.getByText("No signal", { exact: true })).toBeVisible();

  await page.getByPlaceholder("Or type the card code").fill(family.code.toLowerCase());
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Eligible" })).toBeVisible();
  await expect(page.getByText(family.headName, { exact: true })).toBeVisible();

  // Recording waits for the signal (offline recording is MR-19).
  await page.getByRole("button", { name: "✓ Confirm handed over" }).click();
  await expect(page.getByText("No signal: the pickup was not saved.", { exact: false })).toBeVisible();

  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "No card? Search instead" }).click();
  await page.getByLabel("Name, phone or card code").fill(family.headName.split(" ")[0]);
  await expect(page.getByRole("button", { name: new RegExp(family.code) })).toBeVisible();

  await context.setOffline(false);
  await page.goto("/");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("heading", { name: "Log in to AidLedger" })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(async () => ({
        databases: (await indexedDB.databases()).map((d) => d.name),
        caches: await caches.keys(),
      }))
    )
    .toEqual({ databases: [], caches: [] });
});
