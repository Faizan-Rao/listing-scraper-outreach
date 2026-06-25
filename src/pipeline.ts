import "dotenv/config";
import { spawn } from "node:child_process";
import { logger } from "./utils/logger.js";

function runStep(script: string, args: string[] = []): Promise<void> {
  return new Promise((resolve, reject) => {
    logger.info({ script, args }, "Running pipeline step.");
    const child = spawn("npx", ["tsx", script, ...args], { stdio: "inherit" });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${script} exited with code ${code}`));
    });
  });
}

async function main() {
  const csvPath = process.argv[2]; // optional override

  await runStep("src/import.ts", csvPath ? [csvPath] : []);
  await runStep("src/scrape.ts");
  await runStep("src/send.ts");
  await runStep("src/status.ts");

  logger.info("Pipeline complete.");
}

main().catch((err) => {
  logger.error({ err }, "Pipeline failed.");
  process.exitCode = 1;
});
