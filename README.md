# Finance Dashboard

A private, single-user personal finance dashboard. It stores ANZ transactions
(Hopkin Offset + ANZ Credit Card) in Postgres, lets you edit transaction
categories with the changes saved in the database, and imports new bank
statements (CSV or PDF) with a preview, duplicate detection and
auto-categorisation.

This replaces the earlier static dashboard whose category edits only lived in
browser localStorage.

## Architecture

- **Frontend/backend:** Next.js 15 (App Router, TypeScript, Tailwind CSS).
  Server components query Postgres directly; edits go through authenticated
  API routes.
- **Database:** Neon Postgres via Drizzle ORM (`@neondatabase/serverless` +
  `drizzle-orm/neon-http`). Amounts are stored as integer cents. Migrations
  are generated with drizzle-kit (`drizzle/`).
- **Auth:** single-admin credentials login. The password is set on the
  first-run `/setup` page and stored as a bcrypt hash in the
  `admin_credentials` table (changeable later in Settings);
  `ADMIN_PASSWORD_HASH` remains an optional env fallback. `ADMIN_EMAIL`
  plus the effective hash are checked server-side; a signed JWT session
  cookie (jose, httpOnly) is verified by middleware on every route except
  `/login` and the self-guarding `/setup`. There is no public access to
  any data page or API.
- **Flow types:** every category has a `flow_type` roll-up — `earned_income`
  (salary and other earned credits, net), `living_expense` (family-life
  spend, net of refund credits), `mortgage` (mortgage/loan repayments, net
  out — tracked separately, excluded from operating surplus),
  `non_operating` (credits/debts that are neither income nor expenses:
  investment and family transfers, loan drawdowns) and `internal` (card
  repayments, excluded everywhere). The Overview shows the four blocks
  separately with operating surplus (earned − living) and savings rate;
  "Operating only" (`operating=1`) restricts views to earned + living.
  The Overview chart plots one line per flow (non-operating off by
  default; toggles persist in the `series` URL param) with granularity
  scaled to the period (yearly over 36 months, monthly from 3 months,
  weekly below that). Flow types are editable per category in Settings;
  individual items are fixed by re-categorising them. Defaults come from
  the name mapping in `src/lib/flow-types.ts` (unknowns default to living
  expense).
- **Category edits:** every change writes a `category_edits` audit row.
  Single-transaction edits set `has_single_override`; merchant-scope edits
  update all of that merchant's transactions on the account except
  single-overridden ones, and upsert a `merchant_rules` entry used to
  auto-categorise future imports. "Undo last edit" reverses the newest edit
  group.
- **Tabbed shell & shared filters:** Overview, Trends, Transactions and
  Accounts are tabs of one screen. The shared filters (period `from`/`to`,
  `account`, operating mode `operating=1`) live in the URL, are edited in
  the filter bar mounted once in the layout's tab shell, carry across tab
  switches, and are mirrored to localStorage (`fd-filters-v1`) so they
  survive reloads — URL params always win over the stored copy. "Reset
  filters" clears both. Page-specific params (search, category, ledger
  account, pagination) stay within their tab.
- **Dedupe:** each transaction has a deterministic `source_hash`
  (sha256 of account, date, amount, direction, normalized description,
  balance and an occurrence index within the source file), so re-seeding or
  re-importing the same statement never creates duplicates.

## Local development

Prerequisites: Node 20+, a Neon account (free tier is fine).

```bash
npm install
cp .env.example .env.local   # fill in the values below
npm run db:migrate           # create tables in Neon
npm run seed                 # load the legacy finance_data.js history
npm run dev                  # http://localhost:3000
```

### Environment variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Neon Postgres connection string (`...?sslmode=require`) |
| `ADMIN_EMAIL` | The one login email |
| `ADMIN_PASSWORD_HASH` | Optional. Break-glass fallback hash — normally leave unset and set the password on the `/setup` page. Generate with `npm run hash-password` if needed |
| `AUTH_SECRET` | Random 32+ char secret for signing session cookies |
| `SEED_FINANCE_DATA_PATH` | Optional path to `finance_data.js` for `npm run seed` |

`npm run build` succeeds without `DATABASE_URL` set; data pages show a
friendly setup message at runtime until the database is configured.

### First-run setup and password reset

With `DATABASE_URL`, `ADMIN_EMAIL` and `AUTH_SECRET` set and migrations
applied, open the app: `/login` redirects to `/setup`, where you choose
the admin password (12+ characters). It is hashed (bcrypt, cost 12) and
stored in the `admin_credentials` table, and you are signed in straight
away. Change it any time in **Settings → Change password**.

The effective password hash is resolved DB-first: an `admin_credentials`
row wins over `ADMIN_PASSWORD_HASH`, which acts only as a fallback when
no DB row exists.

**Locked out / forgot the password?** In the Neon SQL editor run:

```sql
DELETE FROM admin_credentials;
```

With no DB row and no `ADMIN_PASSWORD_HASH` env var set, `/setup`
becomes available again so you can choose a new password. Alternatively,
set `ADMIN_PASSWORD_HASH` (generate one with `npm run hash-password`)
as a break-glass login while no DB row exists, then change the password
in Settings to store it in the DB.

### Neon setup

1. Create a project at neon.tech (any region; Sydney `ap-southeast-2` if offered).
2. Copy the connection string from the Neon dashboard.
3. Put it in `.env.local` as `DATABASE_URL`, run `npm run db:migrate`, then `npm run seed`.

The seed script is idempotent — re-running it inserts 0 new rows. It decodes
the legacy deflate+base64 columnar payload, creates the two accounts and
categories, inserts transactions, and builds merchant rules from each
merchant's most common category.

## Deploying to Vercel

1. Push this repo to GitHub (keep it **private**).
2. In Vercel, **Add New → Project** and import the GitHub repo. Framework
   preset: Next.js (auto-detected). No build settings need changing.
3. Add environment variables (Project → Settings → Environment Variables):
   `DATABASE_URL`, `ADMIN_EMAIL`, `AUTH_SECRET`
   (`ADMIN_PASSWORD_HASH` is optional — see first-run setup below).
   - Neon option A (integration): use Vercel's Neon integration
     (Storage → Connect Database → Neon) — it provisions/links a Neon
     database and injects `DATABASE_URL` automatically.
   - Neon option B (manual): paste the connection string from your existing
     Neon project.
4. Deploy. Then run migrations and the seed against the production database
   from your machine:
   ```bash
   DATABASE_URL="<production connection string>" npm run db:migrate
   DATABASE_URL="<production connection string>" npm run seed
   ```
5. Open the deployment URL: you are redirected to `/setup` to choose the
   admin password, then signed in. Later visits sign in with
   `ADMIN_EMAIL` and that password.

Recommended extra hardening in Vercel: enable Deployment Protection
(Project → Settings → Deployment Protection) so preview/production URLs also
require Vercel authentication, on top of the app login.

## Importing new statements

Go to **Import**, choose the account (or auto-detect), and upload:

- **ANZ CSV exports** — offset (`date, statement, description, category,
  debit, credit, balance`) and credit card (`date, processedDate, statement,
  card, description, category, type, amount, balance`) formats are detected
  automatically. Generic CSVs with Date/Description/Amount (signed,
  `DD/MM/YYYY` supported) or Debit/Credit columns also work.
- **ANZ PDF statements** — text-based PDFs are parsed line by line; lines
  that look like transactions but fail to parse are listed as warnings,
  never silently dropped. Scanned/image PDFs will not parse.

The preview shows every parsed row with its auto-suggested category
(merchant rules first, then CSV category, then keyword rules, else
"Uncategorised"), whether it is new or a duplicate of an existing
transaction, and warnings for balance discontinuities or date gaps. You can
adjust categories in the preview, then confirm. Confirming inserts only new
rows — existing transactions and your manual edits are never overwritten.
Each import is recorded in the import history and can be rolled back
(transactions from that batch that you have since edited are kept and
flagged).

## Settings

- Add or rename categories and set each category's flow type (the two
  system categories — card repayments and refunds — are rename-protected,
  but their flow type can be changed).
- Review and delete merchant rules.
- Export/import a JSON backup of your category edits (custom categories
  with flow types, all category flow-type choices, manual merchant rules,
  single overrides).
- Reset all edits back to original categories (requires typing `RESET`).
- Change the admin password (current password required).
- Database status: row counts and date coverage per account.

## Tests

```bash
npm test        # vitest unit tests (synthetic data only)
npm run build   # production build; works without DATABASE_URL
```

## Security notes

- The repo must stay private and must never contain real statement files,
  the seed payload, `.env` files or connection strings. `.gitignore`
  excludes `*.csv`, `*.pdf`, `finance_data.js`, `source/` and `.env*`.
- All pages and APIs require the admin session; API routes return 401 when
  unauthenticated. Login, setup and change-password attempts are
  rate-limited. `/setup` refuses to run once a password exists.
- Session cookies are httpOnly, SameSite=Lax, and Secure in production.
- Passwords are only ever stored as a bcrypt hash — in the
  `admin_credentials` table, or optionally in the `ADMIN_PASSWORD_HASH`
  environment variable as a break-glass fallback (generate one locally
  with `npm run hash-password`).
- Account labels in the UI are masked ("Hopkin Offset", "ANZ Credit Card") —
  no account numbers are stored in code.

