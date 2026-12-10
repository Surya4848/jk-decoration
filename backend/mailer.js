import nodemailer from "nodemailer";
import { config } from "./config.js";

export function isMailerConfigured() {
  return Boolean(config.smtpHost && config.smtpFrom);
}

export async function sendPasswordResetEmail(email, token, requestOrigin) {
  if (!isMailerConfigured()) {
    throw new Error("Password reset email is not configured.");
  }
  const origin = config.publicOrigin || requestOrigin;
  const resetUrl = new URL("/admin.html", origin);
  resetUrl.searchParams.set("resetToken", token);
  const transport = nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpSecure,
    auth: config.smtpUser ? { user: config.smtpUser, pass: config.smtpPassword } : undefined,
  });
  await transport.sendMail({
    from: config.smtpFrom,
    to: email,
    subject: "Reset your admin password",
    text: `Use this link within 15 minutes to reset your admin password: ${resetUrl.href}`,
  });
}
