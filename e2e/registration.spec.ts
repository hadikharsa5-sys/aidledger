// MH-11: a volunteer registers a household with consent and sees the QR card;
// without consent nothing is saved, in the form and on the server.
import { type Page } from "@playwright/test";
import { CURRENT_CONSENT_VERSION } from "../lib/consent";
import { consentsFor, householdCount } from "./db";
import { DEMO_USERS, expect, test } from "./fixtures";

// Fictional name, unique per run so tests never see each other's households.
const familyName = () => `E2E Family ${Date.now()}`;

/** Fills steps 1 and 2 of the form and stops on the consent step. */
async function fillUntilConsent(page: Page, headName: string) {
  await page.goto("/households/new");
  await page.getByLabel("Head of household name").fill(headName);
  await page.locator('select[name="headSex"]').selectOption("FEMALE");
  await page.locator('select[name="headAgeBand"]').selectOption("AGE_40_59");
  await page.getByLabel("Area").fill("Hamra");
  await page.getByRole("button", { name: "Next: family members" }).click();

  await page.getByRole("button", { name: "+ Add member" }).click();
  await page.getByLabel("Member 2 name").fill("E2E Child");
  await page.getByLabel("Member 2 relation").selectOption("child");
  await page.getByLabel("Member 2 sex").selectOption("MALE");
  await page.getByLabel("Member 2 age band").selectOption("AGE_5_17");
  await page.getByRole("button", { name: "Next: consent" }).click();

  await expect(page.getByText("Read this to the family", { exact: true })).toBeVisible();
}

const consentBox = (page: Page) => page.getByLabel("I read this to the family and they agreed");
const saveButton = (page: Page) => page.getByRole("button", { name: "Save household" });

test.beforeEach(async ({ loginAs }) => {
  await loginAs("VOLUNTEER");
});

test("a volunteer registers a household with consent and sees its QR card", async ({ page }) => {
  const headName = familyName();
  await fillUntilConsent(page, headName);

  await consentBox(page).check();
  await saveButton(page).click();

  await expect(page.getByRole("heading", { name: "Household registered" })).toBeVisible();
  await expect(page.getByText(headName)).toBeVisible();

  // Saved with its consent: the current text version, recorded by this volunteer.
  const saved = await consentsFor(headName);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ textVersion: CURRENT_CONSENT_VERSION, recordedBy: DEMO_USERS.VOLUNTEER.email });
  const { code } = saved[0];
  expect(code).toMatch(/^AL-[A-Z0-9]{6}$/);

  await page.getByRole("link", { name: "Print card" }).click();
  await expect(page).toHaveURL(/\/households\/[^/]+\/card$/);
  await expect(page.locator(".card .code")).toHaveText(code);
  await expect(page.locator(".card .qr svg")).toBeVisible();
});

test("without consent the household can't be saved", async ({ page }) => {
  const headName = familyName();
  await fillUntilConsent(page, headName);

  await expect(consentBox(page)).not.toBeChecked();
  await expect(saveButton(page)).toBeDisabled();
  expect(await householdCount(headName)).toBe(0);
});

test("the server rejects a registration that arrives without consent", async ({ page }) => {
  const headName = familyName();
  await fillUntilConsent(page, headName);
  await consentBox(page).check();

  // Like a buggy or tampered client: untick the box in the page without telling
  // React, so the form still submits but the request carries no consent.
  await consentBox(page).evaluate((box: HTMLInputElement) => {
    box.checked = false;
  });
  await saveButton(page).click();

  await expect(page.getByRole("alert").filter({ hasText: "The family must agree before you can save." })).toBeVisible();
  await expect(page).toHaveURL(/\/households\/new$/);
  expect(await householdCount(headName)).toBe(0);
});

test("going back from a ticked consent step and pressing Next doesn't save", async ({ page }) => {
  const headName = familyName();
  await fillUntilConsent(page, headName);
  await consentBox(page).check();

  await page.getByRole("button", { name: "← Back" }).click();
  await page.getByRole("button", { name: "Next: consent" }).click();

  await expect(saveButton(page)).toBeVisible();
  await page.waitForTimeout(500);
  expect(await householdCount(headName)).toBe(0);
});

test("AH-13: a likely duplicate shows a warning, and the volunteer can still save", async ({ page }) => {
  // A phone no seeded household has, shared by both registrations.
  const phone = `71${String(Date.now()).slice(-6)}`;
  const first = familyName();
  await fillUntilConsent(page, first);
  await page.getByRole("button", { name: "← Back" }).click();
  await page.getByRole("button", { name: "← Back" }).click();
  await page.locator('input[name="phone"]').fill(phone);
  await page.getByRole("button", { name: "Next: family members" }).click();
  await page.getByRole("button", { name: "Next: consent" }).click();
  await consentBox(page).check();
  await saveButton(page).click();
  await expect(page.getByRole("heading", { name: "Household registered" })).toBeVisible();

  const second = `${first} again`;
  await fillUntilConsent(page, second);
  await page.getByRole("button", { name: "← Back" }).click();
  await page.getByRole("button", { name: "← Back" }).click();
  await page.locator('input[name="phone"]').fill(phone);
  await page.getByRole("button", { name: "Next: family members" }).click();
  await page.getByRole("button", { name: "Next: consent" }).click();
  await consentBox(page).check();
  await saveButton(page).click();

  await expect(page.getByRole("heading", { name: "Possible duplicate" })).toBeVisible();
  await expect(page.getByText(first, { exact: true })).toBeVisible();
  // Volunteers never see the other family's phone (HK-16), and the phone
  // isn't used to match for them, so it can't be used to look a number up.
  await expect(page.getByText("Same phone")).toHaveCount(0);
  // Not as a plain substring: the family names hold the same timestamp digits.
  await expect(page.getByText(new RegExp(`(^|\\D)${phone}(\\D|$)`))).toHaveCount(0);
  expect(await householdCount(second)).toBe(0);

  await page.getByRole("button", { name: "Save anyway, send for review" }).click();
  await expect(page.getByRole("heading", { name: "Household registered" })).toBeVisible();
  await expect(page.getByText("Sent to a coordinator to check for a duplicate")).toBeVisible();
  expect(await householdCount(second)).toBe(1);
});
