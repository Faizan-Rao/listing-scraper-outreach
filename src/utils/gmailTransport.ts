import nodemailer, { type Transporter } from "nodemailer";
import "dotenv/config";

export function createGmailTransport(): Transporter {
  const {
    GMAIL_SENDER_EMAIL,
    GMAIL_CLIENT_ID,
    GMAIL_CLIENT_SECRET,
    GMAIL_REFRESH_TOKEN,
    GMAIL_APP_PASSWORD,
    SMTP_HOST,
    SMTP_PORT,
    SMTP_SECURE,
  } = process.env;

  if (!GMAIL_SENDER_EMAIL || GMAIL_SENDER_EMAIL === "youraddress@gmail.com") {
    throw new Error("GMAIL_SENDER_EMAIL is required and must be valid in .env");
  }

  const isValidAppPassword =
    GMAIL_APP_PASSWORD &&
    GMAIL_APP_PASSWORD.trim() !== "" &&
    !GMAIL_APP_PASSWORD.includes("your-16-digit");

  const isValidOAuth2 =
    GMAIL_CLIENT_ID &&
    !GMAIL_CLIENT_ID.includes("your-client-id") &&
    GMAIL_CLIENT_SECRET &&
    !GMAIL_CLIENT_SECRET.includes("your-client-secret") &&
    GMAIL_REFRESH_TOKEN &&
    !GMAIL_REFRESH_TOKEN.includes("your-refresh-token");

  // If OAuth2 credentials are valid and App Password is not provided, use OAuth2
  if (isValidOAuth2 && !isValidAppPassword) {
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

  // If App Password is provided (or explicit SMTP configuration), use SMTP with App Password
  if (isValidAppPassword) {
    const host = SMTP_HOST || "smtp.gmail.com";
    const port = Number(SMTP_PORT || 465);
    const secure = SMTP_SECURE !== undefined ? SMTP_SECURE === "true" : port === 465;

    return nodemailer.createTransport({
      host,
      port,
      secure,
      auth: {
        user: GMAIL_SENDER_EMAIL,
        pass: GMAIL_APP_PASSWORD.replace(/\s+/g, ""), // strip spaces if any were pasted
      },
    });
  }

  throw new Error(
    "No valid Gmail credentials configured. Set either GMAIL_APP_PASSWORD (with GMAIL_SENDER_EMAIL) " +
      "or valid OAuth2 credentials (GMAIL_CLIENT_ID/SECRET/REFRESH_TOKEN) in .env."
  );
}

