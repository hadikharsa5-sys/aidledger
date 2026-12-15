// MH-09 smoke test: each role can log in and out through the real app.
import { DEMO_USERS, expect, test, type DemoRole } from "./fixtures";

const ROLES = Object.keys(DEMO_USERS) as DemoRole[];
const PAGES = ["/", "/rounds", "/rounds/new", "/households/new", "/duplicates", "/audit"];

for (const role of ROLES) {
  test(`${DEMO_USERS[role].label} can log in and log out`, async ({ page, loginAs }) => {
    await loginAs(role);
    await expect(page).toHaveURL("/");
    // Visit another page and come back, so the browser holds more than one page of the session.
    await page.getByRole("link", { name: "Rounds", exact: true }).first().click();
    await expect(page).toHaveURL("/rounds");
    await page.getByRole("link", { name: "Home", exact: true }).first().click();
    await expect(page).toHaveURL("/");

    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Log in to AidLedger" })).toBeVisible();
    // Nothing from the signed-in pages is left on the page, not even hidden.
    await expect(page.getByRole("heading", { name: "Home" })).toHaveCount(0);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Pages" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Log out" })).toHaveCount(0);

    // Back doesn't bring the dashboard back.
    await page.goBack();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("heading", { name: "Log in to AidLedger" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Home" })).toHaveCount(0);
  });
}

test("after a logout every page sends you to the login page", async ({ page, loginAs }) => {
  await loginAs("ADMIN");
  const session = (await page.context().cookies()).filter((c) => c.name.includes("session-token"));
  expect(session).toHaveLength(1);
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.context().cookies()).some((c) => c.name.includes("session-token"))).toBe(false);

  // A request still running at logout can come back with a renewed session
  // cookie. Put the old one back: it must not count as logged in.
  await page.context().addCookies(session);
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("heading", { name: "Log in to AidLedger" })).toBeVisible();
  }
});

test("someone else can log in on the same browser after a logout", async ({ page, loginAs }) => {
  await loginAs("ADMIN");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await loginAs("VOLUNTEER");
  await expect(page).toHaveURL("/");
  await expect(page.getByText("Admin Demo")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Audit log" })).toHaveCount(0);
});

test("another website can't log you out", async ({ page, loginAs }) => {
  await loginAs("COORDINATOR");
  const res = await page.request.post("/logout", { headers: { Origin: "https://evil.example" }, maxRedirects: 0 });
  expect(res.status()).toBe(403);
  await page.goto("/rounds");
  await expect(page).toHaveURL("/rounds");
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
});

test("logging out with no signal says so and keeps the page", async ({ page, loginAs }) => {
  await loginAs("VOLUNTEER");
  let message = "";
  page.on("dialog", async (dialog) => {
    message = dialog.message();
    await dialog.accept();
  });
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Log out" }).click();
  await expect.poll(() => message).toContain("No signal");
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();

  await page.context().setOffline(false);
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("a signed-out visitor is sent to the login page", async ({ page }) => {
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
  }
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
