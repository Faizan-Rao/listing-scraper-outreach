import nodemailer, { type Transporter } from "nodemailer";
import "dotenv/config";

export function createGmailTransport(): Transporter {
  const {
    GMAIL_SENDER_EMAIL,
    GMAIL_CLIENT_ID,
    GMAIL_CLIENT_SECRET,
    GMAIL_REFRESH_TOKEN,
    GMAIL_APP_PASSWORD,
  } = process.env;

  if (!GMAIL_SENDER_EMAIL) {
    throw new Error("GMAIL_SENDER_EMAIL is required in .env");
  }

  const hasOAuth2 = GMAIL_CLIENT_ID && GMAIL_CLIENT_SECRET && GMAIL_REFRESH_TOKEN;

  if (hasOAuth2) {
    return nodemailer.createTransport({
      service: "gmail",
      auth: {
        type: "OAuth2",
        user: GMAIL_SENDER_EMAIL,
        clientId: GMAIL_CLIENT_ID,
        clientSecret: GMAIL_CLIENT_SECRET,
        refreshToken: GMAIL_REFRESH_TOKEN,
      },
    });
  }

  if (GMAIL_APP_PASSWORD) {
    return nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: GMAIL_SENDER_EMAIL,
        pass: GMAIL_APP_PASSWORD,
      },
    });
  }

  throw new Error(
    "No Gmail credentials configured. Set either GMAIL_CLIENT_ID/SECRET/REFRESH_TOKEN (OAuth2) " +
      "or GMAIL_APP_PASSWORD in .env."
  );
}
