function parsePort(value) {
  const port = Number(value || 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }
  return port;
}

function parseSecureOrigin(value, required) {
  if (!value) {
    if (required) throw new Error("PUBLIC_ORIGIN must be set to the HTTPS site origin in production.");
    return "";
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("PUBLIC_ORIGIN must be a valid origin URL.");
  }
  if (url.origin !== value.replace(/\/$/, "") || url.username || url.password) {
    throw new Error("PUBLIC_ORIGIN must contain only an origin, without credentials or a path.");
  }
  if (required && url.protocol !== "https:") {
    throw new Error("PUBLIC_ORIGIN must use HTTPS in production.");
  }
  return url.origin;
}

function parseTrustProxy(value) {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  if (["loopback", "linklocal", "uniquelocal"].includes(normalized)) return normalized;
  if (/^[1-9]\d*$/.test(normalized)) return Number(normalized);
  throw new Error("TRUST_PROXY must be a positive hop count or a supported proxy subnet name.");
}

const nodeEnv = process.env.NODE_ENV || "development";
if (!["development", "test", "production"].includes(nodeEnv)) {
  throw new Error("NODE_ENV must be development, test, or production.");
}

const mongoUri = process.env.MONGODB_URI || "";
const cloudinaryUrl = process.env.CLOUDINARY_URL || "";
if (nodeEnv === "production" && !mongoUri) {
  throw new Error("MONGODB_URI must be configured in production.");
}
if (nodeEnv === "production" && !cloudinaryUrl) {
  throw new Error("CLOUDINARY_URL must be configured in production.");
}

const tlsKeyPath = process.env.TLS_KEY_PATH || "";
const tlsCertPath = process.env.TLS_CERT_PATH || "";
if (Boolean(tlsKeyPath) !== Boolean(tlsCertPath)) {
  throw new Error("TLS_KEY_PATH and TLS_CERT_PATH must be configured together.");
}

const trustProxy = parseTrustProxy(process.env.TRUST_PROXY || "");
if (nodeEnv === "production" && !tlsKeyPath && !trustProxy) {
  throw new Error("Production requires TLS_KEY_PATH/TLS_CERT_PATH or a trusted HTTPS reverse proxy.");
}

const adminSetupKey = process.env.ADMIN_SETUP_KEY || "";
if (adminSetupKey && adminSetupKey.length < 32) {
  throw new Error("ADMIN_SETUP_KEY must contain at least 32 characters.");
}
const smtpHost = process.env.SMTP_HOST || "";
const smtpUser = process.env.SMTP_USER || "";
const smtpPassword = process.env.SMTP_PASSWORD || "";
const smtpFrom = process.env.SMTP_FROM || "";
const smtpSecureValue = process.env.SMTP_SECURE || "false";
if (!["true", "false"].includes(smtpSecureValue)) {
  throw new Error("SMTP_SECURE must be true or false.");
}
if (
  [smtpHost, smtpUser, smtpPassword, smtpFrom].some(Boolean) &&
  (!smtpHost || !smtpFrom || Boolean(smtpUser) !== Boolean(smtpPassword))
) {
  throw new Error("Configure SMTP_HOST and SMTP_FROM, plus both SMTP_USER and SMTP_PASSWORD when authentication is used.");
}

const publicOrigin = parseSecureOrigin(process.env.PUBLIC_ORIGIN || "", nodeEnv === "production");

export const config = {
  nodeEnv,
  port: parsePort(process.env.PORT),
  host: process.env.HOST || (nodeEnv === "production" ? "0.0.0.0" : "127.0.0.1"),
  trustProxy,
  tlsKeyPath,
  tlsCertPath,
  publicOrigin,
  mongoUri,
  cloudinaryUrl,
  smtpHost,
  smtpPort: parsePort(process.env.SMTP_PORT || "587"),
  smtpSecure: smtpSecureValue === "true",
  smtpUser,
  smtpPassword,
  smtpFrom,
};
