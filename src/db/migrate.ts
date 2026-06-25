import { migrate } from "drizzle-orm/libsql/migrator";
import { db, client } from "./client.js";
import { logger } from "../utils/logger.js";

try {
  await migrate(db, { migrationsFolder: "./drizzle" });
  logger.info("Migrations applied successfully.");
} catch (err) {
  logger.error({ err }, "Migration failed.");
  process.exitCode = 1;
} finally {
  client.close();
}
