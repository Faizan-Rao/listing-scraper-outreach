import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { db } from "./db/client.js";
import { listings } from "./db/schema.js";
import { eq, and, or, like } from "drizzle-orm";
import { createGmailTransport } from "./utils/gmailTransport.js";
import { SendRateTracker } from "./utils/sendRateTracker.js";
import { randomDelayMs, sleep } from "./utils/sanitize.js";
import { logger } from "./utils/logger.js";

const MAX_PER_DAY = Number(process.env.MAX_EMAILS_PER_DAY || 80);
const MAX_PER_HOUR = Number(process.env.MAX_EMAILS_PER_HOUR || 15);
const MIN_DELAY = Number(process.env.SEND_MIN_DELAY_MS || 60000);
const MAX_DELAY = Number(process.env.SEND_MAX_DELAY_MS || 180000);
const BOUNCE_THRESHOLD = Number(process.env.BOUNCE_RATE_THRESHOLD || 0.1);
const DRY_RUN = process.env.SEND_DRY_RUN === "true";
const REPLY_TO = process.env.REPLY_TO_EMAIL || process.env.GMAIL_SENDER_EMAIL || "";
const UNSUBSCRIBE_TEXT =
  process.env.UNSUBSCRIBE_TEXT ||
  'Reply with "unsubscribe" and we will remove you from future emails.';

const htmlTemplate = fs.readFileSync(
  path.resolve("./templates/outreach.html"),
  "utf-8"
);
const textTemplate = fs.readFileSync(
  path.resolve("./templates/outreach.txt"),
  "utf-8"
);

function getFilenameFilter(): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("--filename=") || arg.startsWith("--category=") || arg.startsWith("-f=")) {
      return arg.split("=")[1];
    }
    if (arg === "--filename" || arg === "--category" || arg === "-f") {
      return args[i + 1];
    }
    if (!arg.startsWith("-")) {
      return arg;
    }
  }
  return process.env.FILENAME_FILTER || process.env.SEND_FILENAME;
}

function render(template: string, vars: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(vars)) {
    // Matches {{key}}, {{ key }}, case insensitive
    const regex = new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, "gi");
    out = out.replace(regex, value);
  }
  return out;
}

async function run() {
  const tracker = new SendRateTracker(MAX_PER_DAY, MAX_PER_HOUR);
  const transporter = createGmailTransport();
  const senderEmail = process.env.GMAIL_SENDER_EMAIL!;
  const senderName = process.env.GMAIL_SENDER_NAME || senderEmail;

  const filterArg = getFilenameFilter();
  const conditions = [eq(listings.emailStatus, "scraped")];

  if (filterArg) {
    const cleanFilter = filterArg.trim();
    logger.info({ filter: cleanFilter }, "Filtering candidates by filename or category.");

    const exactFilename = eq(listings.filename, cleanFilter);
    const withCsv = !cleanFilter.toLowerCase().endsWith(".csv")
      ? eq(listings.filename, `${cleanFilter}.csv`)
      : eq(listings.filename, cleanFilter.replace(/\.csv$/i, ""));
    const likeFilename = like(listings.filename, `%${cleanFilter}%`);
    const likeCategory = like(listings.category, `%${cleanFilter}%`);

    conditions.push(or(exactFilename, withCsv, likeFilename, likeCategory)!);
  }

  const candidates = await db
    .select({
      id: listings.id,
      name: listings.name,
      category: listings.category,
      email: listings.email,
      filename: listings.filename,
    })
    .from(listings)
    .where(and(...conditions));

  if (candidates.length === 0) {
    logger.info("No scraped-but-unsent listings found matching criteria.");
    return;
  }

  logger.info(
    { count: candidates.length, maxPerDay: MAX_PER_DAY, maxPerHour: MAX_PER_HOUR, dryRun: DRY_RUN },
    "Starting send run."
  );

  for (const listing of candidates) {
    if (!listing.email) continue;

    // Circuit breaker: stop the whole run if bounce rate is too high.
    const bounceRate = tracker.currentRunBounceRate();
    if (bounceRate > BOUNCE_THRESHOLD) {
      logger.error(
        { bounceRate, threshold: BOUNCE_THRESHOLD },
        "Bounce rate threshold exceeded — pausing send run for manual review."
      );
      break;
    }

    const { allowed, reason } = tracker.canSend();
    if (!allowed) {
      if (reason && reason.includes("Hourly")) {
        const now = new Date();
        const nextHour = new Date(now);
        nextHour.setHours(now.getHours() + 1, 0, 0, 0);
        const msUntilNextHour = nextHour.getTime() - now.getTime();
        const safetyJitter = randomDelayMs(15000, 45000); // 15s to 45s extra buffer
        const totalWaitMs = msUntilNextHour + safetyJitter;
        const waitMinutes = Math.ceil(totalWaitMs / 60000);

        logger.info(
          { reason, waitMinutes },
          `Hourly anti-ban limit reached (${MAX_PER_HOUR}/hour). Auto-pausing for ${waitMinutes}m until the next hour window begins to keep account safe from spam/ban triggers...`
        );
        await sleep(totalWaitMs);
        continue;
      }

      logger.warn({ reason }, `Daily send cap reached (${MAX_PER_DAY}/day) — stopping send run until tomorrow.`);
      break;
    }

    const companyName = (listing.name && listing.name.trim() !== "") ? listing.name.trim() : "your team";
    const vars = {
      name: companyName,
      Company_Name: companyName,
      company_name: companyName,
      companyName: companyName,
      category: listing.category || "your industry",
      senderName,
      unsubscribeText: UNSUBSCRIBE_TEXT,
    };

    const html = render(htmlTemplate, vars);
    const text = render(textTemplate, vars);
    const subject = `Quick note for ${listing.name || "your team"}`;

    if (DRY_RUN) {
      logger.info({ to: listing.email, subject }, "[DRY RUN] would send email.");
      continue;
    }

    try {
      await transporter.sendMail({
        from: `"${senderName}" <${senderEmail}>`,
        to: listing.email,
        replyTo: REPLY_TO,
        subject,
        text,
        html,
      });

      await db.update(listings)
        .set({ emailStatus: "sent", emailSentAt: new Date(), updatedAt: new Date() })
        .where(eq(listings.id, listing.id));

      tracker.recordSent();
      logger.info({ id: listing.id, to: listing.email }, "Email sent.");
    } catch (err) {
      tracker.recordBounce();
      await db.update(listings)
        .set({ emailStatus: "bounced", updatedAt: new Date() })
        .where(eq(listings.id, listing.id));
      logger.error({ id: listing.id, to: listing.email, err }, "Send failed / bounced.");
    }

    // Jittered delay between sends — core anti-ban safeguard.
    await sleep(randomDelayMs(MIN_DELAY, MAX_DELAY));
  }

  logger.info(tracker.snapshot(), "Send run complete.");
}

run().catch((err) => {
  logger.error({ err }, "Sender crashed.");
  process.exitCode = 1;
});
