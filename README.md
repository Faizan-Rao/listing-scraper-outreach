# Listing Scraper & Outreach Pipeline

CSV → SQLite (Drizzle ORM) → Playwright email scraper → Gmail SMTP outreach.

Built and tested against real Google-Maps-style exports (`data/Dubai.csv`, `data/Colorado.csv`, etc.), but the importer is schema-agnostic: any
CSV with similar columns (or extra/different ones) will import fine, since
every original column is preserved as JSON in `raw_data` and the source CSV name is tracked in the `filename` column.

## 1. Setup

```bash
npm install
npx playwright install chromium
cp .env.example .env   # then fill in your real values
```

> **Note on the SQLite driver:** this project uses `@libsql/client` (not
> `better-sqlite3`) specifically because it ships prebuilt binaries for
> Windows/Mac/Linux and needs **no native compilation** — no Visual Studio
> Build Tools, no node-gyp, no Python toolchain required. If you ever see
> node-gyp / "Could not find Visual Studio" errors, it means something in
> your tree is still pulling in a native module; this project as shipped
> should install cleanly with a plain `npm install`.

## 2. Database setup

```bash
npm run db:generate   # generates SQL migration files from schema.ts
npm run db:migrate     # applies migrations to data/listings.db
```

## 3. Run each stage

```bash
npm run import -- ./data/Dubai.csv   # or just `npm run import` (uses CSV_PATH from .env; records source filename)
npm run update-filenames              # scans data/ for .csv files and updates filename column by matching URLs
npm run scrape                        # Playwright scrapes emails for 'pending' rows
npm run send                          # Gmail SMTP sends to 'scraped' rows
npm run status                        # prints counts grouped by email_status
```

Or run the whole thing in sequence:

```bash
npm run pipeline -- ./data/Dubai.csv
```

## 4. Gmail credentials (OAuth2 — recommended)

1. Go to [https://console.cloud.google.com/apis/credentials](https://console.cloud.google.com/apis/credentials)
2. Enable the Gmail API on your project
3. Create an OAuth Client ID (type: Desktop app)
4. Use [https://developers.google.com/oauthplayground](https://developers.google.com/oauthplayground) to generate a refresh
  token with scope `https://mail.google.com/`
5. Put `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`,
  `GMAIL_SENDER_EMAIL` into `.env`

Simpler fallback: enable 2FA on the Gmail account, generate an App Password
at [https://myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords), and set `GMAIL_APP_PASSWORD`
instead (leave the OAuth2 vars blank).

## 5. Anti-ban safeguards built in

**Scraping (Playwright):**

- Max 2–3 concurrent browser contexts
- Randomized 3–8s delay between site visits
- Rotating User-Agent / locale / viewport per context
- Blocks images/fonts/media for speed + lower footprint
- Detects Cloudflare/CAPTCHA challenge pages and backs off instead of retrying forever
- Resume-safe: only touches rows still in `pending` status

**Sending (Gmail SMTP):**

- Configurable daily cap (`MAX_EMAILS_PER_DAY`, default 80 — well under Gmail's ~500/day limit)
- Configurable hourly cap (`MAX_EMAILS_PER_HOUR`, default 15)
- Randomized 60–180s delay between sends
- Persisted rate-limit state (`data/send-state.json`) survives restarts
- Circuit breaker: auto-pauses the run if bounce rate exceeds `BOUNCE_RATE_THRESHOLD` (default 10%)
- Personalized subject/body per recipient (not identical blasts)
- Proper `Reply-To` + unsubscribe footer text

## 6. Dry-run mode

Set `SCRAPE_DRY_RUN=true` or `SEND_DRY_RUN=true` in `.env` to log what
*would* happen without writing scraped data or actually sending emails.

## 7. Project structure

```
src/
  db/schema.ts          Drizzle table definition
  db/client.ts           DB connection singleton
  db/migrate.ts           Migration runner
  import.ts               CSV -> SQLite importer
  scrape.ts                Playwright email scraper
  send.ts                   Gmail SMTP sender
  status.ts                  Status summary CLI
  update-filenames.ts         Scans CSVs & updates filename column in listings table
  pipeline.ts                 Runs import -> scrape -> send -> status
  utils/sanitize.ts            Cleaning, URL normalization, email regex, delay helpers
  utils/logger.ts                Pino logger
  utils/gmailTransport.ts         Nodemailer transport factory (OAuth2 / App Password)
  utils/sendRateTracker.ts         Persistent daily/hourly send-rate state
templates/outreach.html / .txt        Email templates
data/Dubai.csv                         Sample/reference data (50 rows)
.env.example
drizzle.config.ts
```

