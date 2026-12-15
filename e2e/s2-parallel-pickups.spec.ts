// MH-19: S2, "a family can't collect twice", tested through the real app.
//
// Part 1 (online): 20 volunteers, each logged in in their own browser session,
// open the same family on the pickup screen and press Confirm at the same
// moment. Exactly 1 is recorded; the other 19 see "Already collected".
// 100 runs, each with a new family.
// Part 2 (offline): two phones with no signal both hand over to the same
// family, then get their signal back at the same time. One pickup stands and
// the other is kept as a conflict for the coordinator (MR-19).
//
// The lib-level version of part 1 (20 parallel recordPickup calls) is in
// __tests__/pickups.test.ts. Set S2_RUNS to run fewer rounds locally.
import type { Browser, Page } from "@playwright/test";
import { query } from "./db";
import { DEMO_USERS, expect, logIn, test, type LoginUser } from "./fixtures";

const PARALLEL = 20;
const RUNS = Number(process.env.S2_RUNS ?? 100);

const volunteers: LoginUser[] = Array.from({ length: PARALLEL }, (_, i) => {
  const n = String(i + 1).padStart(2, "0");
  return { email: `s2-volunteer-${n}@aidledger.test`, name: `S2 Volunteer ${n}`, label: "Volunteer" };
});

let orgId: string;
const roundIds: string[] = [];

/** An OPEN round that every active family qualifies for. */
async function openRound(name: string) {
  const [round] = await query<{ id: string }>(
    `INSERT INTO "Round" (id, "organisationId", name, date, location, status, eligibility, "createdById")
     SELECT gen_random_uuid()::text, u."organisationId", $1, now(), 'Hall', 'OPEN', '{}'::jsonb, u.id
       FROM "User" u WHERE u.email = $2
     RETURNING id`,
    [name, DEMO_USERS.COORDINATOR.email]
  );
  roundIds.push(round.id);
  return round.id;
}

async function familyCodes(count: number, offset = 0) {
  const rows = await query<{ code: string }>(
    `SELECT code FROM "Household" WHERE "organisationId" = $1 AND status = 'ACTIVE' ORDER BY code LIMIT $2 OFFSET $3`,
    [orgId, count, offset]
  );
  return rows.map((r) => r.code);
}

/**
 * Each volunteer gets their own browser context (cookies, storage), like their own phone.
 * They log in one after the other: 20 password checks at once (bcrypt is slow on
 * purpose) can take longer than the login's 5 s timeout on a slower machine, and
 * logging in isn't what S2 tests. Confirming the pickup stays fully parallel.
 */
async function sessionsFor(browser: Browser, users: LoginUser[]) {
  const sessions = [];
  for (const user of users) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await logIn(page, user);
    sessions.push({ user, context, page });
  }
  return sessions;
}

async function checkCard(page: Page, code: string) {
  await page.getByPlaceholder("Or type the card code").fill(code);
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Eligible" })).toBeVisible();
}

test.beforeAll(async () => {
  // 20 extra volunteers in the demo organisation, with the demo password.
  const [demo] = await query<{ organisationId: string; passwordHash: string }>(
    `SELECT "organisationId", "passwordHash" FROM "User" WHERE email = $1`,
    [DEMO_USERS.VOLUNTEER.email]
  );
  orgId = demo.organisationId;
  for (const v of volunteers) {
    await query(
      `INSERT INTO "User" (id, "organisationId", name, email, "passwordHash", role)
       VALUES (gen_random_uuid()::text, $1, $2, $3, $4, 'VOLUNTEER')
       ON CONFLICT (email) DO NOTHING`,
      [orgId, v.name, v.email, demo.passwordHash]
    );
  }
});

test.afterAll(async () => {
  for (const id of roundIds) {
    await query(`DELETE FROM "PickupConflict" WHERE "roundId" = $1`, [id]);
    await query(`DELETE FROM "Pickup" WHERE "roundId" = $1`, [id]);
    await query(`DELETE FROM "Round" WHERE id = $1`, [id]);
  }
});

test(`${PARALLEL} volunteer sessions confirm the same family at once: exactly 1 is recorded, ${RUNS} runs`, async ({ browser }) => {
  test.setTimeout(30 * 60_000);
  const roundId = await openRound("E2E S2 parallel round");
  const codes = await familyCodes(RUNS);
  expect(codes).toHaveLength(RUNS);

  const sessions = await sessionsFor(browser, volunteers);
  await Promise.all(
    sessions.map(async ({ page }) => {
      await page.goto(`/rounds/${roundId}/scan`);
      await expect(page.getByRole("heading", { name: "E2E S2 parallel round" })).toBeVisible();
    })
  );

  const failures: unknown[] = [];
  for (const [i, code] of codes.entries()) {
    const run = i + 1;
    // Everyone has the family open, then all press Confirm together.
    await Promise.all(sessions.map(({ page }) => checkCard(page, code)));
    await Promise.all(sessions.map(({ page }) => page.getByRole("button", { name: "✓ Confirm handed over" }).click()));

    const recorded = (p: Page) => p.getByRole("status").filter({ hasText: /^✓ Recorded for / });
    const collected = (p: Page) => p.getByRole("alert").filter({ hasText: "Already collected" });
    // Since MR-19 a Confirm that fails for any reason (a server error under
    // load, not only no signal) is kept on the phone as "Saved offline".
    // That's a failed run here, reported as such instead of a timeout.
    const savedOffline = (p: Page) => p.getByRole("alert").filter({ hasText: "Saved offline" });
    const outcomes = await Promise.all(
      sessions.map(async ({ page }) => {
        await expect(recorded(page).or(collected(page)).or(savedOffline(page))).toBeVisible();
        if (await recorded(page).isVisible()) return "recorded";
        return (await collected(page).isVisible()) ? "collected" : "savedOffline";
      })
    );

    const rows = await query<{ volunteer: string }>(
      `SELECT u.name AS volunteer FROM "Pickup" p
         JOIN "Household" h ON h.id = p."householdId" JOIN "User" u ON u.id = p."volunteerId"
        WHERE p."roundId" = $1 AND h.code = $2 AND p."voidedAt" IS NULL`,
      [roundId, code]
    );
    const [audit] = await query<{ n: number }>(
      `SELECT count(*)::int AS n FROM "AuditLog" a JOIN "Household" h ON h.id = a.after->>'householdId'
        WHERE a.action = 'PICKUP_RECORDED' AND a.after->>'roundId' = $1 AND h.code = $2`,
      [roundId, code]
    );
    const winner = sessions[outcomes.indexOf("recorded")]?.user.name;
    const ok = outcomes.filter((o) => o === "recorded").length;
    const offline = sessions.filter((_, s) => outcomes[s] === "savedOffline").map((x) => x.user.name);
    if (ok !== 1 || offline.length || rows.length !== 1 || rows[0].volunteer !== winner || audit.n !== 1) {
      failures.push({ run, code, recorded: ok, savedOffline: offline, pickups: rows.length, audits: audit.n, winner, saved: rows[0]?.volunteer });
    }
    // A phone with a queued pickup would sync it later and muddle the next
    // runs, so stop here and report what happened.
    if (offline.length) break;

    // The 19 others are shown who recorded it, then move on to the next family.
    await Promise.all(
      sessions.map(async ({ page }, s) => {
        if (outcomes[s] !== "collected") return;
        if (winner) await expect(page.getByText(winner, { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Next family" }).click();
      })
    );
  }

  await Promise.all(sessions.map(({ context }) => context.close()));
  expect(failures).toEqual([]);
});

test("two phones with no signal hand over to the same family: after sync one pickup stands, the other is a conflict", async ({ browser }) => {
  test.setTimeout(3 * 60_000);
  const roundId = await openRound("E2E S2 offline round");
  // A family part 1 doesn't use.
  const [code] = await familyCodes(1, RUNS);
  const phones = await sessionsFor(browser, volunteers.slice(0, 2));

  for (const { page, context } of phones) {
    await page.goto(`/rounds/${roundId}/scan`);
    await expect(page.getByText(/Ready for no signal: \d+ families saved/)).toBeVisible();
    await expect
      .poll(() => page.evaluate((path) => caches.match(path).then(Boolean), `/rounds/${roundId}/scan`))
      .toBe(true);

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText("No signal", { exact: true })).toBeVisible();
    await checkCard(page, code);
    await page.getByRole("button", { name: "✓ Confirm handed over" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Saved offline" })).toBeVisible();
    await page.getByRole("button", { name: "Next family" }).click();
    await expect(page.getByText("1 pickup not yet synced")).toBeVisible();
  }

  // Nothing reached the server while offline.
  const none = await query(`SELECT 1 FROM "Pickup" WHERE "roundId" = $1`, [roundId]);
  expect(none).toHaveLength(0);

  // Signal back on both phones at the same time.
  await Promise.all(
    phones.map(async ({ page, context }) => {
      await context.setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
    })
  );
  const synced = (p: Page) => p.getByText("Back online · 1 pickup synced");
  const conflict = (p: Page) => p.getByText("Sync conflict: 1 pickup needs the coordinator");
  const outcomes = await Promise.all(
    phones.map(async ({ page }) => {
      await expect(synced(page).or(conflict(page))).toBeVisible();
      return (await synced(page).isVisible()) ? "synced" : "conflict";
    })
  );
  expect([...outcomes].sort()).toEqual(["conflict", "synced"]);
  const winner = phones[outcomes.indexOf("synced")].user;
  const loser = phones[outcomes.indexOf("conflict")].user;
  await expect(phones[outcomes.indexOf("conflict")].page.getByText("Your pickup was kept and flagged.", { exact: false })).toBeVisible();
  for (const { page } of phones) await expect(page.getByText(/not yet synced/)).toHaveCount(0);

  // One pickup, from the phone that synced first; the other kept as a conflict pointing at it.
  const pickups = await query<{ id: string; email: string; clientId: string | null }>(
    `SELECT p.id, u.email, p."clientId" FROM "Pickup" p JOIN "User" u ON u.id = p."volunteerId"
      WHERE p."roundId" = $1 AND p."voidedAt" IS NULL`,
    [roundId]
  );
  expect(pickups).toHaveLength(1);
  expect(pickups[0].email).toBe(winner.email);
  expect(pickups[0].clientId).toBeTruthy();

  const conflicts = await query<{ email: string; reason: string; existingPickupId: string | null; householdCode: string }>(
    `SELECT u.email, c.reason, c."existingPickupId", c."householdCode" FROM "PickupConflict" c
       JOIN "User" u ON u.id = c."volunteerId" WHERE c."roundId" = $1`,
    [roundId]
  );
  expect(conflicts).toEqual([{ email: loser.email, reason: "already_collected", existingPickupId: pickups[0].id, householdCode: code }]);

  await Promise.all(phones.map(({ context }) => context.close()));
});
