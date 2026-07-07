import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

/**
 * Generic "listings" table.
 *
 * Known/expected columns (from Google-Maps-style scraper CSVs) get typed
 * fields. ANY other columns present in a given CSV are preserved in
 * `rawData` as JSON, so the importer stays dynamic across CSVs that have
 * different or extra headers without requiring schema/code changes.
 */
export const listings = sqliteTable("listings", {
  id: integer("id").primaryKey({ autoIncrement: true }),

  name: text("name"),
  category: text("category"),
  address: text("address"),
  phone: text("phone"),

  // Normalized (tracking params stripped, trimmed) website URL.
  website: text("website"),

  rating: real("rating"),
  reviewCount: integer("review_count"),
  mapsUrl: text("maps_url"),
  filename: text("filename"),

  // Full original row as JSON — keeps import dynamic for varying CSV shapes.
  rawData: text("raw_data", { mode: "json" }).$type<Record<string, unknown>>(),

  // Scraping / outreach state
  email: text("email"),
  emailStatus: text("email_status", {
    enum: [
      "no_website",
      "pending",
      "scraped",
      "not_found",
      "failed",
      "sent",
      "bounced",
    ],
  })
    .notNull()
    .default("pending"),
  scrapeAttempts: integer("scrape_attempts").notNull().default(0),
  emailSentAt: integer("email_sent_at", { mode: "timestamp" }),

  // Dedup helper: normalized website or mapsUrl, used for upsert matching.
  dedupeKey: text("dedupe_key").notNull(),

  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(strftime('%s','now'))`),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(strftime('%s','now'))`),
});

export type Listing = typeof listings.$inferSelect;
export type NewListing = typeof listings.$inferInsert;
