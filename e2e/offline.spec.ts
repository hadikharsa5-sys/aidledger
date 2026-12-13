// HK-23: the pickup screen opens and checks cards with no signal, from the
// round's list kept on the phone, and logging out wipes that list.
// MR-19: a pickup confirmed with no signal waits on the phone and syncs when
// the signal is back.
import { query } from "./db";
import { DEMO_USERS, expect, test } from "./fixtures";

let roundId: string;
let family: { code: string; headName: string };
let family2: { code: string; headName: string };
// SHOTS=dir saves screenshots of the offline screens (for PR descriptions).
const shot = (page: import("@playwright/test").Page, name: string) =>
  process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : Promise.resolve();

test.beforeAll(async () => {
  const [round] = await query<{ id: string }>(
    `INSERT INTO "Round" (id, "organisationId", name, date, location, status, eligibility, "createdById")
     SELECT gen_random_uuid()::text, u."organisationId", 'E2E offline round', now(), 'Hall', 'OPEN', '{}'::jsonb, u.id
       FROM "User" u WHERE u.email = $1
     RETURNING id`,
    [DEMO_USERS.COORDINATOR.email]
  );
  roundId = round.id;
  [family, family2] = await query<{ code: string; headName: string }>(
    `SELECT h.code, h."headName" FROM "Household" h
       JOIN "Round" r ON r."organisationId" = h."organisationId"
      WHERE r.id = $1 AND h.status = 'ACTIVE' AND h."headName" ~ '^[A-Za-z ]+$'
      ORDER BY h.code LIMIT 2`,
    [roundId]
  );
});

test.afterAll(async () => {
  await query(`DELETE FROM "PickupConflict" WHERE "roundId" = $1`, [roundId]);
  await query(`DELETE FROM "Pickup" WHERE "roundId" = $1`, [roundId]);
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

  // Confirmed with no signal: kept on the phone until it syncs (MR-19).
  await page.getByRole("button", { name: "✓ Confirm handed over" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Saved offline" })).toBeVisible();
  await shot(page, "saved-offline");
  await page.getByRole("button", { name: "Next family" }).click();
  await expect(page.getByText("1 pickup not yet synced")).toBeVisible();
  await shot(page, "no-signal-waiting");

  await page.getByRole("button", { name: "No card? Search instead" }).click();
  await page.getByLabel("Name, phone or card code").fill(family.headName.split(" ")[0]);
  await expect(page.getByRole("button", { name: new RegExp(family.code) })).toBeVisible();

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Back online · 1 pickup synced")).toBeVisible();
  await shot(page, "back-online-synced");
  const saved = await query<{ deviceId: string | null; clientId: string | null }>(
    `SELECT p."deviceId", p."clientId" FROM "Pickup" p JOIN "Household" h ON h.id = p."householdId"
      WHERE p."roundId" = $1 AND h.code = $2 AND p."voidedAt" IS NULL`,
    [roundId, family.code]
  );
  expect(saved).toHaveLength(1);
  expect(saved[0].deviceId).toBeTruthy();
  expect(saved[0].clientId).toBeTruthy();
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

test("an offline pickup for a family that already collected on another phone is flagged for the coordinator", async ({ page, context, loginAs }) => {
  await loginAs("VOLUNTEER");
  await page.goto(`/rounds/${roundId}/scan`);
  await expect(page.getByText(/Ready for no signal: \d+ families saved/)).toBeVisible();
  await expect
    .poll(() => page.evaluate((path) => caches.match(path).then(Boolean), `/rounds/${roundId}/scan`))
    .toBe(true);

  await context.setOffline(true);
  await page.reload();
  await page.getByPlaceholder("Or type the card code").fill(family2.code);
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Eligible" })).toBeVisible();
  await page.getByRole("button", { name: "✓ Confirm handed over" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Saved offline" })).toBeVisible();
  await page.getByRole("button", { name: "Next family" }).click();

  // Meanwhile another phone, with signal, recorded the same family.
  await query(
    `INSERT INTO "Pickup" (id, "roundId", "householdId", "volunteerId", "itemsGiven", point)
     SELECT gen_random_uuid()::text, $1, h.id, u.id, '[]'::jsonb, 'Table 1'
       FROM "Household" h, "User" u WHERE h.code = $2 AND u.email = $3`,
    [roundId, family2.code, DEMO_USERS.COORDINATOR.email]
  );

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Sync conflict: 1 pickup needs the coordinator")).toBeVisible();
  await expect(page.getByText("Your pickup was kept and flagged.", { exact: false })).toBeVisible();
  await expect(page.getByText(/pickup synced/)).toHaveCount(0);
  await shot(page, "sync-conflict-volunteer");

  // Kept on the server, never dropped: one recorded pickup and one open conflict.
  const conflicts = await query<{ reason: string; resolvedAt: Date | null }>(
    `SELECT reason, "resolvedAt" FROM "PickupConflict" WHERE "roundId" = $1 AND "householdCode" = $2`,
    [roundId, family2.code]
  );
  expect(conflicts).toEqual([{ reason: "already_collected", resolvedAt: null }]);

  await page.goto("/");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByRole("heading", { name: "Log in to AidLedger" })).toBeVisible();
  await loginAs("COORDINATOR");
  await page.goto(`/rounds/${roundId}`);
  await expect(page.getByText("1 offline pickup needs review", { exact: false })).toBeVisible();
  await page.locator("#sync-conflicts").scrollIntoViewIfNeeded();
  await expect(page.getByText("The family had already collected on another phone")).toBeVisible();
  await shot(page, "sync-conflict-coordinator");

  await page.getByRole("button", { name: "Mark resolved" }).click();
  await page.getByLabel("What was done (required)").fill("Checked with table 1: one parcel only, the offline one was a mis-scan");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/Sync conflicts:\s*0\s*open/)).toBeVisible();
  await expect(page.getByText("1 offline pickup needs review", { exact: false })).toHaveCount(0);
  await shot(page, "sync-conflict-resolved");
});
