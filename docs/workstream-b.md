# Workstream B: registration and duplicates

How a household is registered, how consent and the QR card work, how likely duplicates are found and reviewed, and
how to tune the threshold or extend the name dictionary.
Tickets: AH-07 to AH-19 (owner: Ahmad).

## The flow in short

1. A volunteer opens **Register household** and fills in three steps: head of household, members, consent.
2. Before saving, the form checks for **likely duplicates** and shows a warning with up to 3 matches. The volunteer
   can go back and fix the entry, or **save anyway**.
3. On save the household gets a random **card code** (`AL-XXXXXX`), and its consent is recorded. Detection runs
   again on the saved household and puts any likely duplicate in the **review queue**.
4. The volunteer prints the **QR card**.
5. A coordinator opens **Duplicates**, compares the pair and either **dismisses** it (different families) or
   **merges** it. Nothing is ever merged automatically.

## Where the code is

| What | File |
| --- | --- |
| Name and phone normalisation | `lib/normalize/` (`index.ts`, `arabic.ts`, `latin.ts`, `dictionary.ts`, `phone.ts`) |
| Name dictionary (data, no code) | `lib/normalize/name-variants.json` |
| Validation, registration, duplicate warning, household page data | `lib/households.ts` |
| Card code, QR payload, who may print | `lib/household-code.ts` |
| Consent text and version | `lib/consent.ts` |
| Scoring and detection | `lib/duplicates.ts` |
| Review queue, dismiss, merge | `lib/duplicate-review.ts` |
| Old code → household it was merged into | `lib/survivor.ts` |
| Recompute stored names after a dictionary change | `lib/renormalize.ts`, `scripts/renormalize-names.ts` |
| Detection over existing data | `scripts/detect-duplicates.ts` |
| S1 measurement | `scripts/s1-measure.ts`, results and threshold in `docs/s1-threshold.md` |
| Registration screens | `app/households/` |
| Review screens | `app/duplicates/` |
| Audit log screen and CSV export (AH-19) | `lib/audit-view.ts`, `app/audit/` |
| Screen designs (AH-08) | `docs/design/registration-screens.html` |
| Tests | `__tests__/normalize/`, `households.test.ts`, `household-code.test.ts`, `duplicates.test.ts`, `duplicate-review.test.ts`, `s5-no-auto-merge.test.ts`, `audit-view.test.ts`, `e2e/registration.spec.ts` |

As in workstream C, the functions in `lib/` take the acting user (`actor`) as an argument, so tests call them
directly; the server actions get the actor from the session.

## Registration

`registerHousehold(db, actor, input)`:

1. Checks the permission `household.register` (all roles).
2. Checks consent: `consent.given` must be `true` and `consent.textVersion` must be the current version, otherwise
   `422 consent_required`. Nothing is saved without consent.
3. Validates the input (`validateRegistration`): head name, area, members (at most 30), up to 3 vulnerability flags,
   phone if given. Errors come back as `400` with the field name, so the form can show them next to the field.
4. In one transaction: creates the household with its members and consent row, and writes the audit entry
   `HOUSEHOLD_CREATED`.
5. Runs duplicate detection on the new household. If detection fails, the registration is kept and the error is
   logged; the next `npm run db:detect` picks the pair up.

The stored `headNameNormalized` and `phoneNormalized` are computed here, with the same functions detection uses.

### Consent

The consent text lives in `lib/consent.ts` in English and Arabic, with a version (`CURRENT_CONSENT_VERSION`, now
`v1`). The version the family agreed to is saved with the consent row. To change the text, add a new version
(`v2`) next to the old one and point `CURRENT_CONSENT_VERSION` at it; never edit a version that is already in use,
because saved consents refer to it.

### Card code and QR

- The code is `AL-` plus 6 random characters from an alphabet without look-alikes (no 0/O, 1/I). It says nothing
  about the family. A clash is caught by the unique constraint and a new code is drawn (up to 5 tries).
- The QR holds **only the code** (`qrPayload`). There is no name or phone on it.
- Who may print (`canPrintCard`): coordinators, managers and admins at any time; the volunteer who registered the
  family within 24 hours (first print). Merged and inactive households get no new card (`cardBlockedReason`).
- A card with an old code still works after a merge: pickups and lookups follow `mergedIntoId` to the household it
  was merged into (`resolveSurvivor`).

## Normalisation (AH-07, AH-17)

`normalizeName` turns every spelling of a name into one form, so matching compares like with like:

```
normalizeArabic → normalizeLatin → drop el/al → drop ال after the first word → dictionary
```

- **Arabic**: removes diacritics and tatweel, unifies أ إ آ → ا, ى → ي, ة → ه, and turns PDF presentation forms
  into normal letters.
- **Latin**: lower case, trimmed, single spaces, hyphens as spaces, accents removed (`Élie` → `elie`).
- **Dictionary**: each word is replaced by its main spelling, `mhmd` → `mohammad`, and (since AH-17) the Arabic
  spelling too, `محمد` → `mohammad`.

So `"Mhmd El-Masri"`, `"Mohammad Masri"` and `"محمد المصري"` all become `mohammad masri`.

`normalizePhone` gives `+961XXXXXXXX` for Lebanese numbers in any common format, including Arabic-Indic digits.

### Extending the dictionary

`lib/normalize/name-variants.json` maps a main spelling to its other spellings:

```json
"mohammad": ["mohamad", "mohammed", "mhmd", "محمد"],
"masri": ["المصري", "مصري"]
```

Rules (checked by `__tests__/normalize/dictionary.test.ts`):

- Write every spelling as it looks **after** the Arabic and Latin steps: lower case, one word, no diacritics, ة
  written as ه, ى as ي, أ/إ/آ as ا. For example `فاطمة` goes in as `فاطمه`.
- One spelling belongs to one name only. If a spelling could be two names (Hajar the first name, Hajjar the family
  name), leave it out; a wrong merge is worse than a missed one.
- Add Arabic family names both with and without ال (`المصري`, `مصري`).

After changing the dictionary on a database that already has households:

```bash
npm run db:renormalize   # recompute headNameNormalized for every household
npm run db:detect        # check existing households again
npm run s1               # recall must stay at 90% or more, false flags must not go up
```

New registrations use the new dictionary straight away. `db:renormalize` only changes rows whose stored form
differs, so it is safe to run more than once.

## Duplicate detection (AH-12, AH-13)

### Which households are compared

`findMatches` takes, in the same organisation and only `ACTIVE` households:

- any household with the **same phone**, anywhere
- in the **same area**: a **similar name** (pg_trgm `%`, trigram similarity ≥ 0.3), or the **same number of
  members** (finds a family registered again with the spouse as head)

### Score

`scorePair` adds up, then divides by the maximum (1.55) so the score is 0 to 1:

| Signal | Weight | When |
| --- | --- | --- |
| Same phone | 0.6 | both have a phone and it is equal |
| Similar name | 0.3 × similarity | same area and similarity ≥ `MIN_NAME_SIMILARITY` (0.5) |
| Same area | 0.1 | area equal, case ignored |
| Members in common | 0.5 × shared / larger household | at least 2 member names in common, after normalisation |
| Same size | 0.05 | same number of members |

A pair at or above `THRESHOLD` (0.24) is a likely duplicate. Each signal also gives a readable reason ("Same
phone", "Similar name", "3 of 4 members"), shown in the warning and on the review screen.

### When detection runs

- **Before saving** (`previewDuplicates`, AH-13): on the last step of the form. Saves nothing. The volunteer sees
  up to 3 matches with name, area, date and reasons, never phone numbers or flags.
- **After saving** (`detectDuplicates`): stores each match as an `OPEN` `DuplicateCandidate`, with the earlier
  household as A. A pair that already has a candidate, open, merged or dismissed, is never added again.
- **On existing data**: `npm run db:detect` (`scanOrganisation`), e.g. after seeding or after a dictionary change.

## Review (AH-14, AH-15)

Coordinators, managers and admins (`duplicate.review`) see **Duplicates** with three tabs: open, merged,
dismissed. The compare screen shows both households side by side, with matching fields marked.

- **Dismiss**: the pair is marked `DISMISSED` and never flagged again. Audit: `DUPLICATE_DISMISSED`.
- **Merge**: the coordinator picks which household stays (the survivor). In one transaction, with both rows locked:
  - blocked with `409 both_collected` if both households collected in the same round (the coordinator voids one
    pickup first)
  - members not already in the survivor are moved (a second head becomes "other"), with consents and pickups
  - the other household becomes `MERGED` with `mergedIntoId` set to the survivor; earlier merges into it are
    pointed to the survivor too
  - audit: `DUPLICATE_MERGED`
- A pickup recorded while a merge runs waits for the lock and then fails with `household_merged`, so it is never
  lost or counted twice.

`__tests__/s5-no-auto-merge.test.ts` checks that nothing in the code merges households without a coordinator.

## Tuning the threshold

1. Change `THRESHOLD` (or a weight) in `lib/duplicates.ts`.
2. `npm run db:seed`, `npm run db:detect`, `npm run s1`.
3. Keep the threshold in the gap between the highest non-duplicate and the weakest real duplicate (now 0.20 and
   0.29). Lower finds more but flags more different families; higher misses real ones.
4. Write the new run into `docs/s1-threshold.md`.

## Who can do what

| Action | Volunteer | Coordinator | Manager | Admin |
| --- | --- | --- | --- | --- |
| Register a household, see the duplicate warning | ✓ | ✓ | ✓ | ✓ |
| Print the first card (within 24 h, own registration) | ✓ | ✓ | ✓ | ✓ |
| Reprint a card | | ✓ | ✓ | ✓ |
| See phone, address and flags | | ✓ | ✓ | ✓ |
| Review, dismiss and merge duplicates | | ✓ | ✓ | ✓ |
| View the audit log | | ✓ | ✓ | ✓ |
| Export the audit log as CSV | | | | ✓ |
