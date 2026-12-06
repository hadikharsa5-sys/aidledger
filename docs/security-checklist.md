# Security checklist (KAN-61 / HK-19)

Every route handler, server action and page, checked for four things:

- **Login**: the user must be signed in.
- **Role**: the action is allowed for this role (`lib/permissions.ts`), checked on the server.
- **Org**: only the user's own organisation's data is read or changed.
- **Input**: input is type-checked and length-limited.

Also checked: no personal data in logs or QR codes. Pass done 7 Dec 2026 on `main` at 4c3f319, plus the two actions added by PR #34.

## How access is checked

- `proxy.ts` sends anyone without a session to `/login`, except for `/login` itself, Auth.js and static files.
- Every server action and page gets the user from `requireActor()` (`lib/session.ts`), never from form data.
  Since this pass it reads the user's **role, organisation and active flag from the database on every request**. Before,
  they came from the session cookie, which the proxy renews while the user is active. A deactivated or demoted user kept
  their old access for as long as they kept using the app.
- The lib functions check the role with `authorize()` and scope every query to `actor.organisationId`. Another
  organisation's data is "not found", never "forbidden", so ids can't be probed.
- Next.js checks the Origin header of server actions, which protects them against CSRF.

## Route handlers

| Route | Login | Role | Org | Input | Notes |
|---|---|---|---|---|---|
| `GET /api/auth/*` | – | – | – | Auth.js | Auth.js's own routes |
| `GET /api/rounds/[id]/offline` | ✅ 401 | ✅ `pickup.record` | ✅ | ✅ id from URL, org-scoped | **Fixed:** now uses the database check (`currentActor`). `no-store`. No phone numbers in the list (HK-16). |

## Server actions

| Action | Login | Role | Org | Input | Notes |
|---|---|---|---|---|---|
| `login` | – | – | – | ✅ strings only, no user enumeration, same timing for unknown emails | `callbackUrl` limited to local paths. **No rate limit** → ticket 1 |
| `logout` | – | – | – | – | |
| `registerHouseholdAction` | ✅ | ✅ `household.register` | ✅ | ✅ lengths, member and flag limits, consent required | |
| `dismissAction`, `mergeAction` | ✅ | ✅ `duplicate.review` | ✅ both households | ✅ survivor must be in the pair | |
| `createRoundAction`, `updateRoundAction` | ✅ | ✅ `round.manage` | ✅ | ✅ name, location, items, rules | **Fixed:** at most 50 areas of up to 80 characters |
| `changeStatusAction` | ✅ | ✅ `round.manage` | ✅ | ✅ allowed transitions only; a Closed round is final | |
| `recordPickupAction` | ✅ | ✅ `pickup.record` | ✅ round and household | ✅ | **Fixed:** point and proxy fields cut to the form's lengths (40/100/50/200); non-text values refused |
| `voidPickupAction` | ✅ | ✅ `pickup.void` | ✅ | ✅ | **Fixed:** reason cut to 500. Open rounds only. |
| `lookupCardAction` | ✅ | ✅ `pickup.record` | ✅ | ✅ | **Fixed:** non-text or over-64-character codes are "not found" |
| `searchHouseholdsAction` | ✅ | ✅ `pickup.record` | ✅ | ✅ | **Fixed:** query cut to 100 characters; non-text refused |
| `syncOfflinePickupsAction` (PR #34) | ✅ | ✅ `pickup.record` | ✅ | ✅ batch ≤ 100, ids and lengths checked, clock clamped | Each item goes through `recordPickup` |
| `resolvePickupConflictAction` (PR #34) | ✅ | ✅ `pickup.void` | ✅ | ✅ note required, ≤ 500 | |

## Pages

All pages call `requireActor()`, except `/` (no data) and `/login`. Their data comes from the lib functions above, which
check the role and organisation again. Fields are filtered by role in `lib/visibility.ts`: volunteers never see phone
numbers, addresses, flags or a proxy's ID (HK-16).

| Page | Extra check |
|---|---|
| `/households/new`, `/rounds/new`, `/rounds/[id]/edit` | `authorize` before showing the form |
| `/households/[id]`, `/households/[id]/card` | Org-scoped; card reprint limited by `canPrintCard` |
| `/duplicates/*` | `duplicate.review` in the lib functions |
| `/rounds`, `/rounds/[id]`, `/rounds/[id]/scan` | Sections shown by role (`can(...)`), data re-checked in the lib |
| `/login` | **Fixed:** checks the database too. A deactivated user's old cookie no longer sends them back into the app, which would have caused a redirect loop. |

## Personal data in logs and QR codes

- **Application logs**: no `console.*` calls in `app/` or `lib/`. Auth.js logs only `CredentialsSignin` on a wrong
  password, with no email or password.
- **QR codes**: hold only the household code (`qrPayload` in `lib/household-code.ts`), so a lost card says nothing about the family.
- **Audit log**: rows are kept forever and never edited.
  - **Fixed:** `PICKUP_RECORDED` copied the proxy's name, relation and ID number into the audit row. It now records only
    `proxy: true/false`; the details stay on the pickup, which follows the visibility rules.
  - The other audit rows hold ids, codes, statuses, counts, item lists and reasons.
  - Registration logs the area and the vulnerability flags. Only coordinators, managers and admins can read the audit
    log, and they can already see flags.

## Headers

**Fixed:** every page is now sent with:

- `X-Frame-Options: DENY` (no clickjacking of buttons such as Void)
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: same-origin` (page addresses hold household ids)
- `Permissions-Policy: camera=(self), microphone=(), geolocation=()` (camera for the QR scanner only)

## Not fixed here: to ticket

1. **Login rate limiting.** Nothing slows down password guessing. Needs a limit per email and per IP, with a shared
   store (Netlify functions don't share memory).
2. **Content-Security-Policy.** Needs nonces for Next.js's inline scripts; worth its own ticket and test.
3. **Old audit rows with proxy details.** `PICKUP_RECORDED` rows written before this fix still hold the proxy's name and
   ID. Decide whether to scrub them with a one-off migration, since audit rows are otherwise never edited.
4. **Header name and role.** The user menu shows the name and role from the session cookie, so after a demotion it shows
   the old role until the next login. Access is already correct; this is display only. To fix after PR #34 lands,
   because #34 also changes `app/user-menu.tsx`.

## Tests added

- `__tests__/credentials.test.ts`: `loadActor` uses the database role, refuses a deactivated user, and refuses an unknown or non-text id.
- `__tests__/pickups.test.ts`: no proxy name or ID in the audit row; text fields cut; non-text proxy refused.
- `__tests__/pickup-lookup.test.ts`: long or non-text codes and searches.
- `__tests__/rounds.test.ts`: area limits.
- `e2e/security.spec.ts`: the headers are sent; a user deactivated while logged in is sent to the login page at once,
  with no redirect loop, and the offline API answers 401.
