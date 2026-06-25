import "dotenv/config";
import { db } from "./db/client.js";
import { listings } from "./db/schema.js";
import { sql } from "drizzle-orm";
import { logger } from "./utils/logger.js";

const rows = await db
  .select({
    status: listings.emailStatus,
    count: sql<number>`count(*)`,
  })
  .from(listings)
  .groupBy(listings.emailStatus);

const total = rows.reduce((sum, r) => sum + Number(r.count), 0);

logger.info({ total, breakdown: rows }, "Listing status summary");

const table: { status: string; count: number }[] = rows.map((r) => ({
  status: r.status,
  count: r.count,
}));
table.push({ status: "TOTAL", count: total });
console.table(table);
