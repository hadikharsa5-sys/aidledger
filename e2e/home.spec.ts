// The home page shows each role the pages it can use, and only those.
import { expect, test } from "./fixtures";

const pages = (page: import("@playwright/test").Page) => page.getByRole("navigation", { name: "Pages" });

test("a volunteer sees rounds and registration, not the admin pages", async ({ page, loginAs }) => {
  await loginAs("VOLUNTEER");
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "Open rounds" })).toBeVisible();
  await expect(pages(page).getByRole("link", { name: /Distribution rounds/ })).toBeVisible();
  await expect(pages(page).getByRole("link", { name: /Register a household/ })).toBeVisible();
  for (const name of [/New round/, /Possible duplicates/, /Audit log/]) {
    await expect(pages(page).getByRole("link", { name })).toHaveCount(0);
  }
  await expect(page.getByRole("link", { name: "Duplicates" })).toHaveCount(0);
});

test("an admin sees every page, and the links work", async ({ page, loginAs }) => {
  await loginAs("ADMIN");
  for (const name of [/Distribution rounds/, /Register a household/, /New round/, /Possible duplicates/, /Audit log/]) {
    await expect(pages(page).getByRole("link", { name })).toBeVisible();
  }
  await pages(page)
    .getByRole("link", { name: /Audit log/ })
    .click();
  await expect(page).toHaveURL(/\/audit$/);
  await expect(page.getByRole("link", { name: "Audit log", exact: true })).toHaveAttribute("aria-current", "page");
});
