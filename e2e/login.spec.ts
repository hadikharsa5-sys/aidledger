// MH-09 smoke test: each role can log in and out through the real app.
import { DEMO_USERS, expect, test, type DemoRole } from "./fixtures";

for (const role of Object.keys(DEMO_USERS) as DemoRole[]) {
  test(`${DEMO_USERS[role].label} can log in and log out`, async ({ page, loginAs }) => {
    await loginAs(role);
    await expect(page).toHaveURL("/");

    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Log in to AidLedger" })).toBeVisible();
  });
}

test("a signed-out visitor is sent to the login page", async ({ page }) => {
  await page.goto("/rounds");
  await expect(page).toHaveURL(/\/login/);
});

test("a wrong password shows an error and stays on the login page", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(DEMO_USERS.VOLUNTEER.email);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Log in" }).click();
  // Filtered by text: Next.js adds its own empty role="alert" route announcer to every page.
  await expect(page.getByRole("alert").filter({ hasText: "Wrong email or password." })).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});
