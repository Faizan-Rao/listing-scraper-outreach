import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import csvParser from "csv-parser";
import { db, client } from "./db/client.js";
import { listings } from "./db/schema.js";
import { eq } from "drizzle-orm";
import { cleanField, normalizeWebsite, buildDedupeKey, resolveKnownColumns, type RawRow } from "./utils/sanitize.js";
import { logger } from "./utils/logger.js";

async function updateFilenames(dataDirParam?: string) {
  const dataDir = dataDirParam || process.env.DATA_DIR || "./data";
  const absDataDir = path.resolve(dataDir);

  if (!fs.existsSync(absDataDir)) {
    logger.error({ absDataDir }, "Data directory not found.");
    process.exitCode = 1;
    return;
  }

  // Ensure 'filename' column exists in SQLite table
  try {
    await client.execute("ALTER TABLE listings ADD COLUMN filename TEXT;");
    logger.info("Added 'filename' column to listings table.");
  } catch (err: any) {
    const msg = err?.message || String(err);
    if (
      msg.includes("duplicate column") ||
      msg.includes("already exists") ||
      msg.includes("duplicate column name")
    ) {
      logger.info("'filename' column already exists in listings table.");
    } else {
      logger.warn({ err: msg }, "Note when checking/adding filename column");
    }
  }

  const files = fs.readdirSync(absDataDir);
  const csvFiles = files.filter((f) => f.toLowerCase().endsWith(".csv"));

  logger.info({ count: csvFiles.length, directory: absDataDir }, "Found CSV files to process.");

  let totalRowsProcessed = 0;
  let totalRecordsUpdated = 0;

  for (const file of csvFiles) {
    const filePath = path.join(absDataDir, file);
    const filename = file; // e.g. "Colorado.csv"

    const rows: RawRow[] = [];
    await new Promise<void>((resolve, reject) => {
      fs.createReadStream(filePath)
        .pipe(csvParser())
        .on("data", (row: RawRow) => rows.push(row))
        .on("end", () => resolve())
        .on("error", reject);
    });

    let fileUpdatedCount = 0;
    for (const row of rows) {
      totalRowsProcessed++;
      const { known } = resolveKnownColumns(row);

      const name = cleanField(known.name);
      const address = cleanField(known.address);
      const website = normalizeWebsite(known.website);
      const mapsUrl = cleanField(known.mapsUrl);

      const dedupeKey = buildDedupeKey({ website, mapsUrl, name, address });

      // Match primarily by dedupeKey (which matches how records were imported)
      let existingRows = await db
        .select({ id: listings.id })
        .from(listings)
        .where(eq(listings.dedupeKey, dedupeKey));

      // Fallback matching by website (URL)
      if (existingRows.length === 0 && website) {
        existingRows = await db
          .select({ id: listings.id })
          .from(listings)
          .where(eq(listings.website, website));
      }

      // Fallback matching by mapsUrl
      if (existingRows.length === 0 && mapsUrl) {
        existingRows = await db
          .select({ id: listings.id })
          .from(listings)
          .where(eq(listings.mapsUrl, mapsUrl));
      }

      for (const existing of existingRows) {
        await db
          .update(listings)
          .set({
            filename,
            updatedAt: new Date(),
          })
          .where(eq(listings.id, existing.id));
        fileUpdatedCount++;
        totalRecordsUpdated++;
      }
    }

    logger.info({ file, rows: rows.length, updated: fileUpdatedCount }, `Processed ${file}`);
  }

  logger.info({ totalRowsProcessed, totalRecordsUpdated }, "Finished updating filenames across all CSVs.");
}

const targetDir = process.argv[2] || "./data";
updateFilenames(targetDir).catch((err) => {
  logger.error({ err }, "Update filenames script failed.");
  process.exitCode = 1;
});
