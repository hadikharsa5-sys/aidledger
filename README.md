# AidLedger

NGO beneficiary registry with QR-based aid distribution. TechTalks internship project (React.js / Next.js track).

**Team:** Hadi Kharsa (lead), Mohamad Hussein, Mahmoud Rammal, Ahmad Hajj Diab

## Stack

Created with `npx create-next-app@latest` using the recommended defaults:

- Next.js (App Router) + React
- TypeScript
- Tailwind CSS
- ESLint

## Getting started

You need [Node.js](https://nodejs.org) 22 or newer, [Git](https://git-scm.com) and [Docker](https://www.docker.com) (for the local database).

```bash
git clone https://github.com/hadikharsa5-sys/aidledger.git
cd aidledger
npm install
cp .env.example .env
docker compose up -d
npm run db:migrate
npm run db:seed
npm run dev
```

`npm install` also generates the Prisma client into `generated/prisma` (git-ignored).
`db:migrate` creates the tables, `db:seed` adds a demo organisation and one user per role
(`admin@`, `manager@`, `coordinator@`, `volunteer@aidledger.test`, password `password123`).

`docker compose up -d` starts Postgres 16 with two databases: `aidledger_dev` for the app and `aidledger_test` for tests. The connection strings in `.env.example` already point at them.

Open http://localhost:3000. Edit `app/page.tsx` and the page reloads automatically.

| Command              | What it does                     |
| -------------------- | -------------------------------- |
| `npm run dev`        | Start the dev server             |
| `npm run lint`       | Run ESLint                       |
| `npm run typecheck`  | Type-check with TypeScript       |
| `npm test`           | Run the Vitest tests once        |
| `npm run test:watch` | Run Vitest in watch mode         |
| `npm run test:e2e`   | Run the Playwright end-to-end tests (see below) |
| `npm run build`      | Production build (run before PR) |
| `npm start`          | Serve the production build       |
| `npm run db:migrate` | Apply migrations / create a new one after editing the schema |
| `npm run db:seed`    | Add the demo organisation and users |

## Database

Prisma 7 with PostgreSQL. Schema: `prisma/schema.prisma`, config: `prisma.config.ts`, client: `lib/db.ts`.

- Models (MVP Plan section 7): Organisation, User, Household, Member, Consent, DuplicateCandidate, Round, RoundItem,
  Pickup, AuditLog.
- Import the client with `import { prisma } from "@/lib/db"` and types from `@/generated/prisma/client`.
- `pg_trgm` is enabled in the first migration, with a trigram index on `Household.headNameNormalized` for fuzzy matching.
- After changing the schema run `npm run db:migrate -- --name what-changed` and commit the new folder in `prisma/migrations`.
- **One pickup per household per round** is enforced by the partial unique index
  `Pickup_one_per_household_per_round`, hand-written in
  `prisma/migrations/*_init/migration.sql` (Prisma's schema file can't express it). Voided pickups don't count, so a
  household can collect again after a coordinator voids a mistake. Don't replace it with `@@unique`.
  How rounds and pickups work, and how to run the S2 test: [docs/workstream-c.md](docs/workstream-c.md).
- Every change worth auditing writes its row with `writeAudit(tx, actor, { action, entity, entityId, before, after })`
  from `lib/audit.ts`, using the same transaction client `tx` as the change, so both commit or roll back together.
- Tests that need the database run against `TEST_DATABASE_URL`; pending migrations are applied to it automatically
  before the tests start (`__tests__/setup/migrate-test-db.ts`).

## End-to-end tests

Playwright tests live in `e2e/` and drive the real app in Chromium (MH-09).

- First time only: `npx playwright install chromium` downloads the browser.
- `npm run test:e2e` builds the app, starts it on port 3100 and runs the tests. Postgres must be running.
- They use their own database, `aidledger_e2e` (override with `E2E_DATABASE_URL`; the name must end in `_e2e`).
  It is created if missing, migrated and seeded before every run, so your dev data is never touched.
- Log in with the fixture: `import { test } from "./fixtures"`, then `await loginAs("COORDINATOR")` inside a test
  (`ADMIN`, `COORDINATOR` or `VOLUNTEER`, the demo users from the seed).
- `e2e/s2-parallel-pickups.spec.ts` is the S2 test (MH-19): 20 volunteer sessions confirm the same family at once,
  100 times (about 2 minutes), plus two offline phones syncing the same family. `S2_RUNS=5` runs fewer locally.
- CI runs them in a separate `e2e` job; on failure the HTML report is attached to the run as `playwright-report`.

## Permissions

Who can do what lives in one place: `lib/permissions.ts` (the MVP Plan permission table). Check it on the server at
the start of every server action and route handler, never only by hiding buttons:

```ts
const denied = authorize(actor, "round.manage");
if (denied) return denied; // { status: 403, error: "forbidden" }
```

Use `can(role, "household.viewFlags")` when a role only changes what is shown. Changing a row means changing the
table in `__tests__/permissions.test.ts` too.

## How we work

`main` is protected. Nobody (including the lead) pushes to it directly.

1. Update your local main: `git checkout main && git pull`
2. Create a branch named after the Jira ticket: `git checkout -b KAN-12-beneficiary-form`
3. Commit your work and push the branch: `git push -u origin KAN-12-beneficiary-form`
4. Open a Pull Request into `main` on GitHub and fill in the template.
5. Automatic checks run: **CI** (lint, typecheck, tests and build against a Postgres service), a **Netlify deploy preview** and a **Claude code review** that comments on the PR.
6. Hadi (code owner, `.github/CODEOWNERS`) must approve the PR, and CI must pass, before it can be merged.
7. Address review comments by pushing more commits to the same branch. Merge with "Squash and merge".

## Environments

| Environment | Where                                  | Database                   |
| ----------- | -------------------------------------- | -------------------------- |
| Local       | `npm run dev`                          | `aidledger_dev` in Docker  |
| CI          | GitHub Actions                         | Postgres service container |
| Preview     | Netlify deploy preview, one URL per PR | Neon `dev` branch          |
| Production  | Netlify, from `main`                   | Neon `main` branch         |

Hosted database URLs live only in Netlify environment variables, never in the repo. Each hosted environment also
needs its own `AUTH_SECRET` (generate with `npx auth secret`).

## Login

Auth.js (`next-auth` v5) with email and password, set up in `auth.ts` and `auth.config.ts`.

- `proxy.ts` sends anyone who isn't logged in to `/login`.
- Sessions end after **15 minutes** without activity (`SESSION_IDLE_SECONDS` in `auth.config.ts`), because volunteers
  share phones. Every request restarts the clock.
- The session holds the user's id, role and organisation: `const session = await auth()` then `session.user.role`.
- Passwords are stored as bcrypt hashes. Deactivated users can't log in.

Rules of thumb: keep PRs small (one ticket each), never commit secrets or `.env` files, and use synthetic data only (no real beneficiary data).
