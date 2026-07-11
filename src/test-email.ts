import "dotenv/config";
import { createGmailTransport } from "./utils/gmailTransport.js";
import { logger } from "./utils/logger.js";

async function testEmailConnection() {
  logger.info("Testing Gmail SMTP connection configuration...");

  try {
    const transporter = createGmailTransport();
    
    // Verify SMTP connection and authentication
    await transporter.verify();
    
    logger.info("✅ SUCCESS: Connected to Gmail SMTP successfully!");
    logger.info(`Sender Email configured as: ${process.env.GMAIL_SENDER_EMAIL}`);
  } catch (error: any) {
    logger.error("❌ FAILED: Could not connect or authenticate to Gmail SMTP.");
    logger.error(error.message || error);
    process.exit(1);
  }
}

testEmailConnection();
