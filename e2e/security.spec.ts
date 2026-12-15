// KAN-61 (HK-19): the security pass.
import { query } from "./db";
import { DEMO_PASSWORD, DEMO_USERS, expect, test } from "./fixtures";

const email = `e2e-deactivated-${Date.now()}@aidledger.test`;

test.beforeAll(async () => {
  // A throwaway volunteer with the demo password, so the shared demo users are untouched.
  await query(
    `INSERT INTO "User" (id, "organisationId", name, email, "passwordHash", role)
     SELECT gen_random_uuid()::text, "organisationId", 'Leaving Volunteer', $1, "passwordHash", 'VOLUNTEER'
       FROM "User" WHERE email = $2`,
    [email, DEMO_USERS.VOLUNTEER.email]
  );
});

test.afterAll(async () => {
  await query(`DELETE FROM "User" WHERE email = $1`, [email]);
});

test("pages are sent with the security headers", async ({ request }) => {
  const res = await request.get("/login");
  const headers = res.headers();
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("same-origin");
  expect(headers["permissions-policy"]).toContain("camera=(self)");
});

test("a user deactivated while logged in loses access at once", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText("Leaving Volunteer · Volunteer")).toBeVisible();
  await page.goto("/rounds");
  await expect(page).toHaveURL(/\/rounds$/);

  // Promoted while logged in: the header shows the new role straight away.
  await query(`UPDATE "User" SET role = 'COORDINATOR' WHERE email = $1`, [email]);
  await page.reload();
  await expect(page.getByText("Leaving Volunteer · Coordinator")).toBeVisible();

  await query(`UPDATE "User" SET active = false WHERE email = $1`, [email]);

  // The session cookie is still valid, but the next page is refused, and the
  // login page shows the form instead of sending them back (no redirect loop).
  await page.goto("/rounds");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole("heading", { name: "Log in to AidLedger" })).toBeVisible();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByText("Leaving Volunteer", { exact: false })).toHaveCount(0);

  // The offline list API refuses it too.
  const api = await page.request.get("/api/rounds/any-round/offline");
  expect(api.status()).toBe(401);
});
