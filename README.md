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
- **Auth:** single-admin credentials login. `ADMIN_EMAIL` +
  `ADMIN_PASSWORD_HASH` (bcrypt) checked server-side; a signed JWT session
  cookie (jose, httpOnly) is verified by middleware on every route except
  `/login`. There is no public access to any data page or API.
- **Holistic rules:** `Card Repayment (Internal)` is excluded from income and
  spend; `Refunds & Credits` credits offset spend; debits are spend; other
  credits are income. "Operating cashflow only" additionally excludes
  international inflows, loan drawdowns and capital/family transfers.
- **Category edits:** every change writes a `category_edits` audit row.
  Single-transaction edits set `has_single_override`; merchant-scope edits
  update all of that merchant's transactions on the account except
  single-overridden ones, and upsert a `merchant_rules` entry used to
  auto-categorise future imports. "Undo last edit" reverses the newest edit
  group.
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
| `ADMIN_PASSWORD_HASH` | bcrypt hash — generate with `npm run hash-password` |
| `AUTH_SECRET` | Random 32+ char secret for signing session cookies |
| `SEED_FINANCE_DATA_PATH` | Optional path to `finance_data.js` for `npm run seed` |

`npm run build` succeeds without `DATABASE_URL` set; data pages show a
friendly setup message at runtime until the database is configured.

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
   `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, `AUTH_SECRET`.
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
5. Open the deployment URL and sign in with `ADMIN_EMAIL` and your password.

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

- Add or rename categories (system categories used by the holistic
  calculations are rename-protected).
- Review and delete merchant rules.
- Export/import a JSON backup of your category edits (custom categories,
  manual merchant rules, single overrides).
- Reset all edits back to original categories (requires typing `RESET`).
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
  unauthenticated. Login attempts are rate-limited.
- Session cookies are httpOnly, SameSite=Lax, and Secure in production.
- Passwords are only ever stored as a bcrypt hash in an environment
  variable; generate it locally with `npm run hash-password`.
- Account labels in the UI are masked ("Hopkin Offset", "ANZ Credit Card") —
  no account numbers are stored in code.
