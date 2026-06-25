import "dotenv/config";
import fs from "node:fs";
import csvParser from "csv-parser";
import { db } from "./db/client.js";
import { listings } from "./db/schema.js";
import { eq } from "drizzle-orm";
import { cleanField, normalizeWebsite, buildDedupeKey } from "./utils/sanitize.js";
import { logger } from "./utils/logger.js";

interface RawRow {
  [key: string]: string;
}

// Map of "known" CSV header variants -> our typed column. Matching is
// case-insensitive and tolerant of minor naming differences so the same
// importer works across slightly different scraper exports.
const HEADER_ALIASES: Record<string, string[]> = {
  name: ["name", "company", "company name", "business name", "title"],
  category: ["category", "type", "business type", "industry"],
  address: ["address", "location", "full address"],
  phone: ["phone", "phone number", "contact", "telephone"],
  website: ["website", "url", "site", "web", "domain"],
  rating: ["rating", "stars", "score"],
  reviewCount: ["reviewcount", "review count", "reviews", "number of reviews"],
  mapsUrl: ["mapsurl", "maps url", "google maps url", "map link", "gmaps"],
};

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s_]+/g, " ");
}

function resolveKnownColumns(row: RawRow): {
  known: Record<string, string | undefined>;
  matchedHeaders: Set<string>;
} {
  const known: Record<string, string | undefined> = {};
  const matchedHeaders = new Set<string>();

  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const normalizedAliases = aliases.map(normalizeHeader);
    const matchKey = Object.keys(row).find((key) =>
      normalizedAliases.includes(normalizeHeader(key))
    );
    if (matchKey) {
      known[field] = row[matchKey];
      matchedHeaders.add(matchKey);
    }
  }

  return { known, matchedHeaders };
}

async function importCsv(filePath: string) {
  if (!fs.existsSync(filePath)) {
    logger.error({ filePath }, "CSV file not found.");
    process.exitCode = 1;
    return;
  }

  let total = 0;
  let inserted = 0;
  let updatedExisting = 0;
  let skippedNoWebsite = 0;

  const rows: RawRow[] = [];

  await new Promise<void>((resolve, reject) => {
    fs.createReadStream(filePath)
      .pipe(csvParser())
      .on("data", (row: RawRow) => rows.push(row))
      .on("end", () => resolve())
      .on("error", reject);
  });

  logger.info({ count: rows.length, filePath }, "CSV parsed, starting import.");

  for (const row of rows) {
    total++;
    const { known, matchedHeaders } = resolveKnownColumns(row);

    const name = cleanField(known.name);
    const category = cleanField(known.category);
    const address = cleanField(known.address);
    const phone = cleanField(known.phone);
    const website = normalizeWebsite(known.website);
    const mapsUrl = cleanField(known.mapsUrl);

    const ratingRaw = cleanField(known.rating);
    const rating = ratingRaw ? Number.parseFloat(ratingRaw) : null;

    const reviewCountRaw = cleanField(known.reviewCount);
    const reviewCount = reviewCountRaw
      ? Number.parseInt(reviewCountRaw.replace(/[^\d]/g, ""), 10)
      : null;

    // Preserve every column not consumed into a typed field, plus the raw
    // values of typed fields too, so nothing from the source CSV is lost.
    const rawData: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      rawData[key] = value;
    }

    const dedupeKey = buildDedupeKey({ website, mapsUrl, name, address });
    const emailStatus = website ? "pending" : "no_website";
    if (!website) skippedNoWebsite++;

    const existingRows = await db
      .select({ id: listings.id })
      .from(listings)
      .where(eq(listings.dedupeKey, dedupeKey))
      .limit(1);
    const existing = existingRows[0];

    if (existing) {
      await db.update(listings)
        .set({
          name,
          category,
          address,
          phone,
          website,
          rating: Number.isFinite(rating as number) ? rating : null,
          reviewCount: Number.isFinite(reviewCount as number) ? reviewCount : null,
          mapsUrl,
          rawData,
          updatedAt: new Date(),
        })
        .where(eq(listings.id, existing.id));
      updatedExisting++;
    } else {
      await db.insert(listings)
        .values({
          name,
          category,
          address,
          phone,
          website,
          rating: Number.isFinite(rating as number) ? rating : null,
          reviewCount: Number.isFinite(reviewCount as number) ? reviewCount : null,
          mapsUrl,
          rawData,
          dedupeKey,
          emailStatus,
        });
      inserted++;
    }
  }

  logger.info(
    { total, inserted, updatedExisting, skippedNoWebsite },
    "Import complete."
  );
}

const csvPath = process.argv[2] || process.env.CSV_PATH || "./data/Dubai.csv";
importCsv(csvPath).catch((err) => {
  logger.error({ err }, "Import failed.");
  process.exitCode = 1;
});
