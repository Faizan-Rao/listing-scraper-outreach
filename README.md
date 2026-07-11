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
npm run test:email                    # instantly verify Gmail SMTP connection & credentials before sending
npm run send                          # Gmail SMTP sends outreach emails to 'scraped' rows
npm run status                        # prints counts grouped by email_status
```

### Filename & Category Filtering when Sending
You can instruct `npm run send` to only target records from a specific CSV file or category:
```bash
npm run send -- Colorado.csv          # match by exact/partial filename
npm run send -- --category="Plumbers" # match explicitly by category
FILENAME_FILTER=Colorado.csv npm run send
```

Or run the whole pipeline in sequence:
```bash
npm run pipeline -- ./data/Dubai.csv
```

## 4. Gmail credentials (App Password — Recommended)

The simplest and most reliable setup is using a **Google App Password** with explicit SMTP configuration:
1. Enable 2-Factor Authentication on your Gmail/Google account.
2. Generate a 16-digit App Password at [https://myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
3. Set the following variables in `.env` (leave `GMAIL_CLIENT_ID` / OAuth vars empty):
```env
GMAIL_SENDER_EMAIL=youraddress@gmail.com
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
GMAIL_APP_PASSWORD=your16digitpassword
```
4. Test connection instantly with `npm run test:email`.

*Optional OAuth2 Alternative:* You can also authenticate using `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, and `GMAIL_REFRESH_TOKEN` created via the Google Cloud Console (`https://mail.google.com/` scope).

## 5. Anti-ban safeguards built in

**Scraping (Playwright):**
- Max 2–3 concurrent browser contexts
- Randomized 3–8s delay between site visits
- Rotating User-Agent / locale / viewport per context
- Blocks images/fonts/media for speed + lower footprint
- Detects Cloudflare/CAPTCHA challenge pages and backs off instead of retrying forever
- Resume-safe: only touches rows still in `pending` status

**Sending (Gmail SMTP & Deliverability):**
- **⚡ Auto-Pause & Resume:** When the hourly cap (`MAX_EMAILS_PER_HOUR`) is reached, `npm run send` does not abort; it automatically sleeps with a safety jitter (`15–45s` buffer) until the clock ticks over to the next hour, then wakes up and continues sending seamlessly.
- **⏱️ Human-Like Pacing:** Randomized delays (`SEND_MIN_DELAY_MS=60000` to `SEND_MAX_DELAY_MS=120000`) pace sending at an average of ~1.5 minutes per email (~40 emails/hour max).
- **📊 Daily Quota:** Configurable daily cap (`MAX_EMAILS_PER_DAY=80`) keeps volume well within personal/startup deliverability sweet spots without alerting spam algorithms.
- **🚨 Circuit Breaker:** Auto-pauses the entire run if bounce rate exceeds `BOUNCE_RATE_THRESHOLD` (`10%`) to protect domain reputation.
- **🏷️ Dynamic Personalization:** Automatically injects the target company name (`{{Company_Name}}` / `{{name}}`) from the database row (`listing.name`) into HTML/text templates, falling back gracefully to `"your team"`.
- **📬 Proper Headers:** Ensures matching `Reply-To` (`REPLY_TO_EMAIL`) + clear unsubscribe footer text (`{{unsubscribeText}}`).
- **💾 Persisted State:** Tracks daily and hourly counts in `data/send-state.json` so limits survive terminal or system restarts.

## 6. Dry-run mode

Set `SCRAPE_DRY_RUN=true` or `SEND_DRY_RUN=true` in `.env` to log what *would* happen without writing scraped data or actually sending emails.

## 7. Project structure

```
src/
  db/schema.ts          Drizzle table definition
  db/client.ts           DB connection singleton
  db/migrate.ts           Migration runner
  import.ts               CSV -> SQLite importer
  scrape.ts                Playwright email scraper
  send.ts                   Gmail SMTP sender (supports filename/category filtering & auto-pause)
  status.ts                  Status summary CLI
  test-email.ts               Gmail SMTP credentials verification script
  update-filenames.ts         Scans CSVs & updates filename column in listings table
  pipeline.ts                 Runs import -> scrape -> send -> status
  utils/sanitize.ts            Cleaning, URL normalization, email regex, delay helpers
  utils/logger.ts                Pino logger
  utils/gmailTransport.ts         Nodemailer transport factory (OAuth2 / App Password + SMTP_HOST)
  utils/sendRateTracker.ts         Persistent daily/hourly send-rate state
templates/outreach.html / .txt        Email templates
data/Dubai.csv                         Sample/reference data (50 rows)
.env.example
drizzle.config.ts
```

