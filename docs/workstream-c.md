# Workstream C: distribution rounds and pickups

How distribution rounds and pickups work, why a household can only collect once per round, and how to run the S2 test.
Tickets: MR-08 to MR-18 (owner: Mahmoud).

## The day in short

1. A coordinator **creates a round**: name, date, location, the items each household gets, and who is eligible.
2. The coordinator **opens** it. The round page shows the **expected list**: the households that match the rules.
3. On the day, volunteers press **Start scanning**, scan each family's card (or search by name, phone or card code),
   check the result screen and press **Confirm**.
4. If a pickup was recorded by mistake, a coordinator **voids** it with a reason. The family can then collect again.
5. The coordinator **closes** the round. No more pickups are accepted.

## Where the code is

| What | File |
| --- | --- |
| Create, edit, open and close rounds; expected list | `lib/rounds.ts` |
| Eligibility rules, shared by the expected list and the pickup check | `lib/eligibility.ts` |
| Record, void and list pickups | `lib/pickups.ts` |
| Card lookup and search for the scan screen | `lib/pickup-lookup.ts` |
| Round pages and their server actions | `app/rounds/` |
| Scan screen (camera, typed code, search, result screens, proxy) | `app/rounds/[id]/scan/` |
| Void button and pickup history | `app/rounds/[id]/void-button.tsx`, `app/rounds/[id]/page.tsx` |
| Server actions for pickups | `app/pickups/actions.ts` |
| Tests | `__tests__/rounds.test.ts`, `__tests__/pickups.test.ts`, `__tests__/pickup-lookup.test.ts` |
| Screen designs (MR-08) | `docs/design/pickup-screens.html` |
| QR scan speed tool and results (MR-09) | `tools/qr-scan-test/` |

The functions in `lib/` take the acting user (`actor`) as an argument instead of reading the session, so tests can call
them directly. The server actions get the actor from the session with `requireActor()` and pass it in.

## Rounds

### Status

```
DRAFT ──open──▶ OPEN ──close──▶ CLOSED
```

- The only moves are Draft → Open and Open → Closed. There is no way back: a closed round stays closed, and an open
  round can't go back to draft because pickups may already exist.
- A round needs **at least one item** before it can open (`422 no_items`). The items are counted inside the same
  transaction as the status change, after the round row is locked, and edits lock that row too. So opening a round
  and removing all its items at the same moment can't leave an Open round with no items.
- **Draft:** everything can be edited.
- **Open:** only name, date and location can change. Items and eligibility are locked (`409 round_open`), so every
  family in the round gets the same thing under the same rules.
- **Closed:** nothing can change (`409 round_closed`).
- Pickups are only accepted while a round is **Open** (`422 round_not_open`). The scan screen says "Round is not open"
  for Draft and Closed rounds.
- Every create, edit and status change writes an audit row (`ROUND_CREATED`, `ROUND_UPDATED`, `ROUND_STATUS_CHANGED`).
- Status changes use `updateMany ... where status = <old status>`. If two coordinators press "Close" at once, only one
  wins and the other gets `409 status_changed`.

### Eligibility rules

Stored on the round as JSON: `{ areas?, flags?, minHouseholdSize? }`. A household is eligible when it passes all of
the rules that are set:

| Rule | Passes when |
| --- | --- |
| `areas` | the household's area is one of them |
| `flags` | the household has **at least one** of these vulnerability flags |
| `minHouseholdSize` | the household has at least this many members |

An empty rule set means everyone is eligible. `checkEligibility` returns the first rule that fails (`area`, `flags`
or `household_size`), and the "Not eligible" screen shows it to the volunteer in plain words.

Saved rules are read with `readRoundEligibility`. If they are missing or can't be parsed, that is an **error**
(`422 invalid_eligibility`), never "no rules": otherwise every household would count as eligible. The expected list,
the card lookup, search and `recordPickup` all refuse, the round page shows a red warning, and the scan screen says
"Round rules can't be read". Forms always validate rules, so this only happens if the database is edited directly.

### Expected list (MR-11)

The **active** households that pass the rules. Merged households are left out (they point to the household that
replaced them), so a family that was registered twice is counted once. The expected list and the pickup check both use
`checkEligibility`, so they can never disagree about who qualifies.

## Pickups

### Recording a pickup (`recordPickup`)

In order, it checks:

1. The user's role may record pickups (all roles can).
2. If someone else is collecting (a **proxy**), their name, relation and an ID number or note are all filled in
   (`400 proxy_incomplete`).
3. The round belongs to the user's organisation (`404`) and is Open (`422 round_not_open`).
4. The card code belongs to a household in the same organisation (`404 household_not_found`) that is not merged or
   inactive (`422`).
5. The round's rules can be read (`422 invalid_eligibility`) and the household passes them (`422 not_eligible` with
   the reason).

Then, **in one transaction**, it inserts the pickup (with a copy of the items given, the volunteer, the table/point and
the proxy) and writes the `PICKUP_RECORDED` audit row. Both are saved, or neither is.

Rounds, households and pickups of another organisation behave exactly like ones that don't exist (404), so a user
can't tell what other NGOs have.

### Why a household can only collect once per round

The obvious way would be to check first and insert after:

```
1. SELECT: has this household collected in this round?   → no
2. INSERT the pickup
```

This is **not safe**. If two volunteers scan the same card at the same moment, both run step 1 before either runs
step 2. Both see "no", and both insert. The family gets two parcels.

So we don't check first. The database itself refuses the second row, using a **partial unique index**:

```sql
CREATE UNIQUE INDEX "Pickup_one_per_household_per_round"
  ON "Pickup" ("roundId", "householdId")
  WHERE "voidedAt" IS NULL;
```

- **Unique on (roundId, householdId):** Postgres allows at most one row per household per round. When two inserts
  race, Postgres makes the second one wait for the first. Once the first commits, the second fails with a unique
  violation. This happens inside the database, so it holds however many volunteers, servers or tabs are involved.
- **`WHERE "voidedAt" IS NULL` (the "partial" part):** only pickups that are not voided count. After a coordinator
  voids a mistake, the household can collect again, and the voided row stays in the table as history.

`recordPickup` just inserts. When Prisma reports the unique violation (error `P2002`), it looks up the pickup that
won and returns `409 already_collected` with when, by which volunteer, at which table and through which proxy. The
volunteer sees the "Already collected" screen with those details. The losing transaction is rolled back, so it leaves
no pickup row and no audit row.

**Things not to change:**

- Prisma's schema language can't express a partial index, so it is **hand-written** in
  `prisma/migrations/20261120172800_init/migration.sql`. `schema.prisma` only has a comment about it.
- Don't replace it with `@@unique([roundId, householdId])` in the schema. That would block a household from ever
  collecting again after a void.
- Don't add a "has this household already collected?" check before the insert as the protection. It is fine for
  showing a screen early (the lookup does that), but only the index makes it safe.
- A test checks the index is in the database: "has the partial unique index ..." in `__tests__/pickups.test.ts`.

### Voiding a pickup (MR-16)

- Coordinators and admins only (`403` for others). A reason is required (`400 reason_required`).
- It sets `voidedAt`, `voidedById` and `voidReason`, and writes a `PICKUP_VOIDED` audit row, in one transaction. The
  pickup row is never deleted.
- The update only matches pickups that are not already voided, so voiding the same pickup twice gives
  `404 pickup_not_found_or_already_voided` and only one audit row.
- "Pickups recorded" on the round pages counts only pickups that are not voided. The pickup history on the round page
  shows voided ones struck through, with who cancelled them, when and why.
- **Only while the round is Open.** A Closed round's numbers go into donor reports, so a void there gives
  `409 round_closed` and the Void button is hidden. The round's row is locked (`FOR SHARE`) before the void, so a
  void and a close at the same moment run one after the other.

### The scan screen (MR-13, MR-14)

`/rounds/<id>/scan`, built for a phone held in one hand:

- **Camera:** uses `qr-scanner`, which decodes in a web worker and uses the phone's built-in barcode reader when there
  is one. The same card is ignored for 3 seconds, so one card isn't scanned twice by accident.
- **Type the code:** for a damaged card or a phone without a camera.
- **Search:** at least 2 characters. It matches the card code from the start, the phone number (last digits, with or
  without +961 or 0), or the name. Name search uses `pg_trgm` word similarity, so spelling differences
  ("Atieh" and "Attiyeh") and typos still match. It shows up to 20 active households and answers in under a second on
  500 households.
- **No phone on screen (HK-16):** volunteers see the name, area, card code and household size only. The phone is not
  shown, masked or not, and is never sent to the browser; search can still match on it.
- **Result screens:** Eligible (green, with the items and Confirm), Already collected (red, with who, when, where and
  the proxy), Not eligible (orange, with the reason). There are also screens for a replaced (merged) card, an inactive
  household, an unknown card and a round that isn't open.
- **Proxy:** a checkbox on the Eligible screen. Name, relation and ID or note are required.
- **Table/point:** typed once and remembered on the phone (`localStorage`), then saved with each pickup.
- The lookup only reads. Confirm is what records the pickup, so the index above still decides who wins.

## The S2 test: no double pickups under load

The brief asks that double pickups are blocked 100% of the time. The S2 test checks this against a real Postgres:

- 20 volunteers record a pickup for **the same household at the same moment** (`Promise.all`).
- The test checks that exactly **1** gets `201`, the other **19** get `409 already_collected`, there is exactly **1**
  pickup row and exactly **1** `PICKUP_RECORDED` audit row.
- It repeats this for **100 households** (2,000 pickup attempts). Any failed run is collected and the test fails if
  there is even one.

### How to run it

The test needs a Postgres database, so start Docker first.

1. Start the database (from the repo folder):

   ```bash
   docker compose up -d
   ```

2. Make sure `TEST_DATABASE_URL` is set in `.env` (it is in `.env.example`). The tests apply any pending migrations to
   that database before they start.

3. Run only the S2 test:

   ```bash
   npx vitest run __tests__/pickups.test.ts -t "S2"
   ```

   It takes about 10–15 seconds. You should see `Tests  1 passed`.

   Or run every test with `npm test`. S2 is part of it, and CI runs it on every pull request.

If `TEST_DATABASE_URL` is not set, the database tests are **skipped**, not failed. Check that the output says
`1 passed`, not `skipped`.

**If S2 fails**, it prints the runs that went wrong, for example
`{ run: 12, ok: 2, conflicts: 18, rows: 2, audits: 2 }`. `ok: 2` means two pickups were saved for one household:
check that the index exists in your database:

```bash
docker exec -i aidledger-team-db-1 psql -U aidledger -d aidledger_test -c '\d "Pickup"'
```

The list of indexes should include `"Pickup_one_per_household_per_round" UNIQUE, btree ("roundId", "householdId") WHERE "voidedAt" IS NULL`.
If it is missing, the database was created from an old migration. Recreate it with `npx prisma migrate reset`
(this **deletes all data** in that database).

The offline half of S2 (two phones offline, then syncing) belongs to MH-19 and MR-19.

## Who can do what

From `lib/permissions.ts`:

| Action | Admin | Manager | Coordinator | Volunteer |
| --- | :-: | :-: | :-: | :-: |
| See rounds | ✓ | ✓ | ✓ | ✓ |
| Create, edit, open, close rounds (`round.manage`) | ✓ | | ✓ | |
| See the expected list and pickup history (`round.viewExpected`) | ✓ | ✓ | ✓ | |
| Record a pickup (`pickup.record`) | ✓ | ✓ | ✓ | ✓ |
| Void a pickup (`pickup.void`) | ✓ | | ✓ | |

These are checked on the server in every function above, not only by hiding buttons.

## Still open

- **MR-17:** fixes from the usability test (MH-16) and scan times on the 2 older phones.
- **MR-19:** offline pickups that sync later. `Pickup.recordedAt` (when it happened) is already separate from
  `createdAt` (when the server saved it) for this.
- **MR-20:** donor PDF export.
- **Reopening a closed round:** corrections after closing are meant to go through reopening the round (audited).
  Rounds can't be reopened yet (Closed is final), so that move still needs to be built.
