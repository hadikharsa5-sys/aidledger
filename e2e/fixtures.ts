// Log-in fixtures for the end-to-end tests. Use `test` from this file instead
// of @playwright/test, then call `await loginAs("COORDINATOR")` in a test.
import { test as base, expect, type Page } from "@playwright/test";

// The demo users created by prisma/seed.ts (same emails and password).
export const DEMO_PASSWORD = "password123";
export const DEMO_USERS = {
  ADMIN: { email: "admin@aidledger.test", name: "Admin Demo", label: "Admin" },
  MANAGER: { email: "manager@aidledger.test", name: "Manager Demo", label: "Manager" },
  COORDINATOR: { email: "coordinator@aidledger.test", name: "Coordinator Demo", label: "Coordinator" },
  VOLUNTEER: { email: "volunteer@aidledger.test", name: "Volunteer Demo", label: "Volunteer" },
} as const;
export type DemoRole = keyof typeof DEMO_USERS;

export type LoginUser = { email: string; name: string; label: string };

/** Logs in through the real login form and waits until the user menu shows who is signed in. */
export async function logIn(page: Page, role: DemoRole | LoginUser) {
  const user = typeof role === "string" ? DEMO_USERS[role] : role;
  await page.goto("/login");
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText(`${user.name} · ${user.label}`)).toBeVisible();
}

export const test = base.extend<{ loginAs: (role: DemoRole) => Promise<void> }>({
  // Named `provide`, not Playwright's usual `use`, so ESLint doesn't mistake it for a React hook.
  loginAs: async ({ page }, provide) => {
    await provide((role) => logIn(page, role));
  },
});

export { expect };
