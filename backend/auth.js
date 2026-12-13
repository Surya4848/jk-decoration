import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  DATA_DIR,
  ensurePersistentDirectory,
  ensurePrivateDirectory,
  isPathWithin,
} from "./storage.js";

const scrypt = promisify(scryptCallback);
const configuredAuthFile = process.env.ADMIN_AUTH_FILE || "";
if (process.env.NODE_ENV === "production" && !configuredAuthFile) {
  throw new Error("ADMIN_AUTH_FILE must point to a persistent file in production.");
}
if (process.env.NODE_ENV === "production" && !path.isAbsolute(configuredAuthFile)) {
  throw new Error("ADMIN_AUTH_FILE must be an absolute path in production.");
}
const AUTH_FILE = path.resolve(
  configuredAuthFile || path.join(import.meta.dirname, "data", "admin-auth.json")
);
const isProduction = process.env.NODE_ENV === "production";
if (isProduction && !isPathWithin(DATA_DIR, AUTH_FILE)) {
  throw new Error("ADMIN_AUTH_FILE must be inside DB_DIR in production.");
}
const PASSWORD_BYTES = 64;
const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;
const passwordResetTokens = new Map();
const sessions = new Map();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function readAccount() {
  if (isProduction) {
    ensurePersistentDirectory(path.dirname(AUTH_FILE), DATA_DIR);
  }
  if (!fs.existsSync(AUTH_FILE)) return null;
  return JSON.parse(fs.readFileSync(AUTH_FILE, "utf8"));
}

function writeAccount(account) {
  const accountDir = path.dirname(AUTH_FILE);
  if (isProduction) {
    ensurePersistentDirectory(accountDir, DATA_DIR);
  } else {
    ensurePrivateDirectory(accountDir);
  }
  const temporaryPath = `${AUTH_FILE}.${randomBytes(8).toString("hex")}.tmp`;
  let descriptor;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", 0o600);
    fs.writeFileSync(descriptor, JSON.stringify(account, null, 2), "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporaryPath, AUTH_FILE);
    if (process.platform !== "win32") fs.chmodSync(AUTH_FILE, 0o600);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
  }
}

function normalizedEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Enter a valid email address.");
  }
  return email;
}

function validatedName(value) {
  const name = String(value || "").trim();
  if (!name || name.length > 80) throw new Error("Name must be between 1 and 80 characters.");
  return name;
}

function validatedPassword(value) {
  if (typeof value !== "string" || value.length < 10 || value.length > 128) {
    throw new Error("Password must be between 10 and 128 characters.");
  }
  return value;
}

async function passwordHash(password, salt) {
  return scrypt(password, salt, PASSWORD_BYTES);
}

async function buildAccount({ name, email, password }) {
  const salt = randomBytes(16).toString("hex");
  return {
    name: validatedName(name),
    email: normalizedEmail(email),
    salt,
    passwordHash: (await passwordHash(validatedPassword(password), salt)).toString("hex"),
    logoDataUrl: "",
    createdAt: new Date().toISOString(),
  };
}

function publicProfile(account) {
  if (!account) return null;
  return {
    name: account.name,
    email: account.email,
    logoDataUrl: account.logoDataUrl || "",
  };
}

export function hasAdminAccount() {
  return Boolean(readAccount());
}

export async function createAdminAccount({ name, email, password }) {
  if (readAccount()) throw new Error("An admin account already exists.");
  const account = await buildAccount({ name, email, password });
  if (readAccount()) throw new Error("An admin account already exists.");
  writeAccount(account);
  return publicProfile(account);
}

export async function replaceAdminAccount({ name, email, password }) {
  const account = await buildAccount({ name, email, password });
  writeAccount(account);
  passwordResetTokens.clear();
  removeAllAdminSessions();
  return publicProfile(account);
}

export async function authenticateAdmin(emailValue, password) {
  const account = readAccount();
  const email = String(emailValue || "").trim().toLowerCase();
  if (!account || email !== account.email || typeof password !== "string") {
    await passwordHash(String(password || ""), "admin-login-dummy-salt");
    return null;
  }

  const actual = await passwordHash(password, account.salt);
  const expected = Buffer.from(account.passwordHash, "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  return publicProfile(account);
}

function resetTokenHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

function findPasswordReset(token, now = Date.now()) {
  if (typeof token !== "string" || !token) return null;
  const hash = resetTokenHash(token);
  const entry = passwordResetTokens.get(hash);
  if (!entry || entry.expiresAt <= now) {
    passwordResetTokens.delete(hash);
    return null;
  }
  return { hash, entry };
}

export function createPasswordResetToken(emailValue) {
  const email = String(emailValue || "").trim().toLowerCase();
  const account = readAccount();
  if (!account || email !== account.email) return null;

  const now = Date.now();
  for (const [hash, entry] of passwordResetTokens) {
    if (entry.expiresAt <= now) passwordResetTokens.delete(hash);
  }
  const token = randomBytes(32).toString("base64url");
  passwordResetTokens.set(resetTokenHash(token), {
    email: account.email,
    expiresAt: now + PASSWORD_RESET_TTL_MS,
  });
  return token;
}

export function isPasswordResetTokenValid(token, now = Date.now()) {
  return Boolean(findPasswordReset(token, now));
}

export async function resetAdminPassword(token, newPassword) {
  const password = validatedPassword(newPassword);
  const reset = findPasswordReset(token);
  const account = readAccount();
  if (!reset || !account || account.email !== reset.entry.email) {
    throw new Error("Password reset link is invalid or expired.");
  }

  const salt = randomBytes(16).toString("hex");
  account.salt = salt;
  account.passwordHash = (await passwordHash(password, salt)).toString("hex");
  writeAccount(account);
  passwordResetTokens.clear();
  removeAllAdminSessions();
  return publicProfile(account);
}

function validatedLogo(value) {
  if (value === "") return "";
  if (typeof value !== "string" || value.length > 1_500_000) {
    throw new Error("Profile logo must be an image smaller than 1 MB.");
  }
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new Error("Choose a PNG, JPEG, WebP, or GIF image.");

  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length > 1_000_000) throw new Error("Profile logo must be smaller than 1 MB.");
  const validSignature = {
    png: bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    jpeg: bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
    webp: bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP",
    gif: /^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6)),
  }[match[1]];
  if (!validSignature) throw new Error("The selected file is not a valid image.");
  return value;
}

export async function updateAdminProfile({
  name,
  email,
  currentPassword,
  newPassword,
  logoDataUrl,
}) {
  const account = readAccount();
  if (!account) throw new Error("Admin account is not configured.");

  account.name = validatedName(name);
  account.email = normalizedEmail(email);
  if (logoDataUrl !== undefined) account.logoDataUrl = validatedLogo(logoDataUrl);

  if (newPassword) {
    const currentHash = await passwordHash(String(currentPassword || ""), account.salt);
    const expectedHash = Buffer.from(account.passwordHash, "hex");
    if (currentHash.length !== expectedHash.length || !timingSafeEqual(currentHash, expectedHash)) {
      throw new Error("Current password is incorrect.");
    }
    const salt = randomBytes(16).toString("hex");
    account.salt = salt;
    account.passwordHash = (await passwordHash(validatedPassword(newPassword), salt)).toString("hex");
    passwordResetTokens.clear();
  }

  writeAccount(account);
  return publicProfile(account);
}

export function createAdminSession() {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(token);
  }
  const token = randomBytes(32).toString("hex");
  const csrfToken = randomBytes(32).toString("hex");
  sessions.set(token, { expiresAt: now + SESSION_TTL_MS, csrfToken, accountSalt: readAccount()?.salt });
  return { token, csrfToken, maxAgeSeconds: SESSION_TTL_MS / 1000 };
}

export function isAdminSessionValid(token) {
  const session = sessions.get(token);
  if (!session) return false;
  const account = readAccount();
  if (session.expiresAt <= Date.now() || !account || session.accountSalt !== account.salt) {
    sessions.delete(token);
    return false;
  }
  return true;
}

export function isAdminCsrfTokenValid(sessionToken, csrfToken) {
  const session = sessions.get(sessionToken);
  if (!session || session.expiresAt <= Date.now() || typeof csrfToken !== "string") return false;
  const actual = Buffer.from(csrfToken);
  const expected = Buffer.from(session.csrfToken);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function removeAdminSession(token) {
  sessions.delete(token);
}

export function removeAllAdminSessions() {
  sessions.clear();
}

export function getPublicAdminProfile() {
  return publicProfile(readAccount());
}
