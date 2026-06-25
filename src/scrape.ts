import "dotenv/config";
import { chromium, type Browser, type BrowserContext } from "playwright";
import PQueue from "p-queue";
import { db } from "./db/client.js";
import { listings } from "./db/schema.js";
import { eq } from "drizzle-orm";
import { extractEmails, randomDelayMs, randomUserAgent, sleep } from "./utils/sanitize.js";
import { logger } from "./utils/logger.js";

const CONCURRENCY = Number(process.env.SCRAPE_CONCURRENCY || 2);
const MIN_DELAY = Number(process.env.SCRAPE_MIN_DELAY_MS || 3000);
const MAX_DELAY = Number(process.env.SCRAPE_MAX_DELAY_MS || 8000);
const NAV_TIMEOUT = Number(process.env.SCRAPE_NAV_TIMEOUT_MS || 20000);
const MAX_RETRIES = Number(process.env.SCRAPE_MAX_RETRIES || 2);
const BATCH_SIZE = Number(process.env.SCRAPE_BATCH_SIZE || 50);
const DRY_RUN = process.env.SCRAPE_DRY_RUN === "true";

const SUBPAGES = ["", "/contact", "/contact-us", "/about", "/about-us"];

const LOCALES = ["en-US", "en-GB", "en-AE"];

/** Heuristic check for bot-challenge / blocked pages so we don't retry forever against them. */
function looksLikeChallenge(title: string, bodySnippet: string): boolean {
  const haystack = `${title} ${bodySnippet}`.toLowerCase();
  return [
    "cloudflare",
    "checking your browser",
    "captcha",
    "are you human",
    "access denied",
    "attention required",
  ].some((needle) => haystack.includes(needle));
}

async function scrapeOneSite(context: BrowserContext, baseUrl: string): Promise<{
  emails: string[];
  blocked: boolean;
}> {
  const page = await context.newPage();

  // Block heavy resources to speed up navigation and reduce footprint.
  await page.route("**/*", (route) => {
    const type = route.request().resourceType();
    if (["image", "font", "media"].includes(type)) {
      return route.abort();
    }
    return route.continue();
  });

  const foundEmails = new Set<string>();
  let blocked = false;

  try {
    for (const subpath of SUBPAGES) {
      let url: string;
      try {
        url = new URL(subpath, baseUrl).toString();
      } catch {
        continue;
      }

      try {
        const response = await page.goto(url, {
          timeout: NAV_TIMEOUT,
          waitUntil: "domcontentloaded",
        });
        if (!response || !response.ok()) continue;

        const title = await page.title().catch(() => "");
        const bodyText = await page.innerText("body").catch(() => "");

        if (looksLikeChallenge(title, bodyText.slice(0, 500))) {
          blocked = true;
          break;
        }

        // mailto: links
        const mailtoHrefs = await page
          .$$eval('a[href^="mailto:"]', (els) =>
            els.map((el) => el.getAttribute("href") || "")
          )
          .catch(() => [] as string[]);
        for (const href of mailtoHrefs) {
          const addr = href.replace(/^mailto:/i, "").split("?")[0];
          if (addr) foundEmails.add(addr.toLowerCase());
        }

        // visible text regex scan
        for (const email of extractEmails(bodyText)) {
          foundEmails.add(email);
        }

        if (foundEmails.size > 0) break; // stop once we have something
      } catch {
        // navigation failure on this particular subpage; try the next one
        continue;
      }

      await sleep(randomDelayMs(800, 1800)); // small pause between subpages of same site
    }
  } finally {
    await page.close().catch(() => {});
  }

  return { emails: Array.from(foundEmails), blocked };
}

async function processListing(browser: Browser, listing: { id: number; website: string | null }) {
  if (!listing.website) return;

  const context = await browser.newContext({
    userAgent: randomUserAgent(),
    locale: LOCALES[Math.floor(Math.random() * LOCALES.length)],
    timezoneId: "Asia/Dubai",
    viewport: { width: 1280 + Math.floor(Math.random() * 200), height: 800 },
  });

  let attempt = 0;
  let result: { emails: string[]; blocked: boolean } | null = null;

  while (attempt <= MAX_RETRIES) {
    try {
      result = await scrapeOneSite(context, listing.website);
      break;
    } catch (err) {
      attempt++;
      logger.warn({ id: listing.id, attempt, err }, "Scrape attempt failed, retrying.");
      await sleep(randomDelayMs(2000, 5000) * attempt); // backoff
    }
  }

  await context.close().catch(() => {});

  if (!result) {
    await db.update(listings)
      .set({
        emailStatus: "failed",
        scrapeAttempts: attempt,
        updatedAt: new Date(),
      })
      .where(eq(listings.id, listing.id));
    logger.error({ id: listing.id }, "Scrape failed after retries.");
    return;
  }

  if (DRY_RUN) {
    logger.info({ id: listing.id, emails: result.emails, blocked: result.blocked }, "[DRY RUN] scrape result");
    return;
  }

  const status = result.blocked
    ? "failed"
    : result.emails.length > 0
    ? "scraped"
    : "not_found";

  await db.update(listings)
    .set({
      email: result.emails[0] || null,
      emailStatus: status,
      scrapeAttempts: attempt,
      updatedAt: new Date(),
    })
    .where(eq(listings.id, listing.id));

  logger.info({ id: listing.id, status, email: result.emails[0] }, "Listing updated.");
}

async function run() {
  const pending = await db
    .select({ id: listings.id, website: listings.website })
    .from(listings)
    .where(eq(listings.emailStatus, "pending"))
    .limit(BATCH_SIZE);

  if (pending.length === 0) {
    logger.info("No pending listings to scrape.");
    return;
  }

  logger.info({ count: pending.length, concurrency: CONCURRENCY, dryRun: DRY_RUN }, "Starting scrape batch.");

  const browser = await chromium.launch({ headless: true });
  const queue = new PQueue({ concurrency: CONCURRENCY });

  for (const listing of pending) {
    queue.add(async () => {
      await processListing(browser, listing);
      await sleep(randomDelayMs(MIN_DELAY, MAX_DELAY)); // pacing between sites
    });
  }

  await queue.onIdle();
  await browser.close();

  logger.info("Scrape batch complete.");
}

run().catch((err) => {
  logger.error({ err }, "Scraper crashed.");
  process.exitCode = 1;
});
