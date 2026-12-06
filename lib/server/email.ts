import "server-only";

import nodemailer, { Transporter } from "nodemailer";

function getSmtpConfig() {
  const host = process.env.SMTP_HOST ?? "localhost";
  const port = parseInt(process.env.SMTP_PORT ?? "54324", 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.EMAIL_FROM ?? "noreply@localhost";

  return { host, port, user, pass, from };
}

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (transporter) return transporter;

  const { host, port, user, pass } = getSmtpConfig();

  transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: user && pass ? { user, pass } : undefined,
    logger: process.env.NODE_ENV === "development",
    debug: process.env.NODE_ENV === "development",
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
  });

  return transporter;
}

export interface SendEmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

export interface SendEmailResult {
  sent: boolean;
  reason?: string;
}

const EMAIL_ENABLED = process.env.EMAIL_ENABLED === "true";

export async function sendEmail(options: SendEmailOptions): Promise<SendEmailResult> {
  if (!EMAIL_ENABLED) {
    console.log("[EMAIL DISABLED] Would send email");
    return { sent: false, reason: "EMAIL_DISABLED" };
  }

  const { from } = getSmtpConfig();
  const transporter = getTransporter();

  await transporter.sendMail({
    from,
    to: options.to,
    subject: options.subject,
    html: options.html,
    text: options.text ?? options.html.replace(/<[^>]*>/g, ""),
  });

  return { sent: true };
}

export function buildRecoveryEmailVerificationHtml(verifyUrl: string): string {
  return `
<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  </head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #1f2937; max-width: 600px; margin: 0 auto; padding: 24px;">
    <div style="background: #f9fafb; border-radius: 8px; padding: 32px;">
      <h1 style="margin: 0 0 16px; font-size: 24px; font-weight: 600; color: #111827;">Verify your recovery email</h1>
      <p style="margin: 0 0 24px; font-size: 16px; color: #374151;">
        You requested to connect this address as the recovery email for your Meridian account.
      </p>
      <p style="margin: 0 0 16px; font-size: 16px; color: #374151;">
        <a href="${verifyUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 6px; font-weight: 500;">Verify recovery email</a>
      </p>
      <p style="margin: 24px 0 0; font-size: 14px; color: #6b7280;">
        This link expires in 30 minutes.
      </p>
      <p style="margin: 16px 0 0; font-size: 14px; color: #6b7280;">
        If you did not request this change, you can safely ignore this email.
      </p>
    </div>
  </body>
</html>
  `.trim();
}