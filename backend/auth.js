import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { getCollection, runDbTransaction } from "./db.js";

const scrypt = promisify(scryptCallback);
const PASSWORD_BYTES = 64;
const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const ACCOUNT_ID = "auth:account";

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

async function readAccount(session) {
  return getCollection().findOne(
    { _id: ACCOUNT_ID, kind: "admin-account" },
    session ? { session } : undefined,
  );
}

function tokenHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

function hashesMatch(actualValue, expectedHex) {
  const actual = Buffer.from(actualValue);
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function hasAdminAccount() {
  return Boolean(await readAccount());
}

export async function createAdminAccount({ name, email, password }) {
  const account = await buildAccount({ name, email, password });
  try {
    await runDbTransaction(async (session) => {
      if (await readAccount(session)) throw new Error("An admin account already exists.");
      await getCollection().insertOne(
        { _id: ACCOUNT_ID, kind: "admin-account", ...account },
        { session },
      );
    });
  } catch (error) {
    if (error?.code === 11000) throw new Error("An admin account already exists.");
    throw error;
  }
  return publicProfile(account);
}

export async function replaceAdminAccount({ name, email, password }) {
  const account = await buildAccount({ name, email, password });
  await runDbTransaction(async (session) => {
    await getCollection().replaceOne(
      { _id: ACCOUNT_ID },
      { _id: ACCOUNT_ID, kind: "admin-account", ...account },
      { upsert: true, session },
    );
    await getCollection().deleteMany(
      { kind: { $in: ["admin-session", "password-reset"] } },
      { session },
    );
  });
  return publicProfile(account);
}

export function validateAdminImportAccount(sourceAccount) {
  if (
    !sourceAccount
    || typeof sourceAccount !== "object"
    || typeof sourceAccount.salt !== "string"
    || !/^[a-f0-9]{32}$/i.test(sourceAccount.salt)
    || typeof sourceAccount.passwordHash !== "string"
    || !/^[a-f0-9]{128}$/i.test(sourceAccount.passwordHash)
  ) {
    throw new Error("The source admin account is invalid; the account was not imported.");
  }
  const account = {
    name: validatedName(sourceAccount.name),
    email: normalizedEmail(sourceAccount.email),
    salt: sourceAccount.salt,
    passwordHash: sourceAccount.passwordHash,
    logoDataUrl: validatedLogo(sourceAccount.logoDataUrl || ""),
    createdAt: typeof sourceAccount.createdAt === "string"
      ? sourceAccount.createdAt
      : new Date().toISOString(),
  };
  return account;
}

function accountsMatch(existing, account) {
  return existing.email === account.email
    && existing.salt === account.salt
    && existing.passwordHash === account.passwordHash;
}

export async function assertAdminImportSafe(sourceAccount) {
  const account = validateAdminImportAccount(sourceAccount);
  const existing = await readAccount();
  if (existing && !accountsMatch(existing, account)) {
    throw new Error("A different admin account already exists; refusing to overwrite it.");
  }
}

export async function importAdminAccount(sourceAccount, session) {
  const account = validateAdminImportAccount(sourceAccount);
  const importRecord = async (activeSession) => {
    const existing = await readAccount(activeSession);
    if (!existing) {
      await getCollection().insertOne(
        { _id: ACCOUNT_ID, kind: "admin-account", ...account },
        { session: activeSession },
      );
      return;
    }
    if (!accountsMatch(existing, account)) {
      throw new Error("A different admin account already exists; refusing to overwrite it.");
    }
  };
  if (session) await importRecord(session);
  else await runDbTransaction(importRecord);
  return publicProfile(account);
}

export async function importAdminAccountIfAbsent(sourceAccount) {
  const account = validateAdminImportAccount(sourceAccount);
  if (sourceAccount.email !== account.email) {
    throw new Error("Source admin email must already be normalized; refusing to alter it.");
  }

  try {
    await runDbTransaction(async (session) => {
      const collection = getCollection();
      const accountById = await collection.findOne({ _id: ACCOUNT_ID }, { session });
      const accountByKind = await collection.findOne({ kind: "admin-account" }, { session });
      if (accountById || accountByKind) {
        throw new Error("An admin account already exists; refusing to overwrite it.");
      }
      await collection.insertOne(
        { _id: ACCOUNT_ID, kind: "admin-account", ...account },
        { session },
      );
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw new Error("An admin account already exists; refusing to overwrite it.");
    }
    throw error;
  }
  return publicProfile(account);
}

export async function authenticateAdmin(emailValue, password) {
  const account = await readAccount();
  const email = String(emailValue || "").trim().toLowerCase();
  if (!account || email !== account.email || typeof password !== "string") {
    await passwordHash(String(password || ""), "admin-login-dummy-salt");
    return null;
  }

  const actual = await passwordHash(password, account.salt);
  if (!hashesMatch(actual, account.passwordHash)) return null;
  return publicProfile(account);
}

export async function createPasswordResetToken(emailValue) {
  const email = String(emailValue || "").trim().toLowerCase();
  const account = await readAccount();
  if (!account || email !== account.email) return null;

  const token = randomBytes(32).toString("base64url");
  const hash = tokenHash(token);
  await getCollection().insertOne({
    _id: `auth:reset:${hash}`,
    kind: "password-reset",
    email: account.email,
    expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
  });
  return token;
}

export async function isPasswordResetTokenValid(token, now = Date.now()) {
  if (typeof token !== "string" || !token) return false;
  const reset = await getCollection().findOne({
    _id: `auth:reset:${tokenHash(token)}`,
    kind: "password-reset",
  });
  return Boolean(reset && reset.expiresAt.getTime() > now);
}

export async function resetAdminPassword(token, newPassword) {
  const password = validatedPassword(newPassword);
  if (typeof token !== "string" || !token) {
    throw new Error("Password reset link is invalid or expired.");
  }
  const hash = tokenHash(token);
  await runDbTransaction(async (session) => {
    const collection = getCollection();
    const reset = await collection.findOne(
      { _id: `auth:reset:${hash}`, kind: "password-reset" },
      { session },
    );
    const account = await readAccount(session);
    if (!reset || reset.expiresAt.getTime() <= Date.now() || !account || account.email !== reset.email) {
      throw new Error("Password reset link is invalid or expired.");
    }
    const salt = randomBytes(16).toString("hex");
    account.salt = salt;
    account.passwordHash = (await passwordHash(password, salt)).toString("hex");
    await collection.replaceOne({ _id: ACCOUNT_ID }, account, { session });
    await collection.deleteMany(
      { kind: { $in: ["admin-session", "password-reset"] } },
      { session },
    );
  });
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
  let updatedAccount;
  await runDbTransaction(async (session) => {
    const account = await readAccount(session);
    if (!account) throw new Error("Admin account is not configured.");

    account.name = validatedName(name);
    account.email = normalizedEmail(email);
    if (logoDataUrl !== undefined) account.logoDataUrl = validatedLogo(logoDataUrl);

    if (newPassword) {
      const currentHash = await passwordHash(String(currentPassword || ""), account.salt);
      if (!hashesMatch(currentHash, account.passwordHash)) {
        throw new Error("Current password is incorrect.");
      }
      const salt = randomBytes(16).toString("hex");
      account.salt = salt;
      account.passwordHash = (await passwordHash(validatedPassword(newPassword), salt)).toString("hex");
    }

    await getCollection().replaceOne({ _id: ACCOUNT_ID }, account, { session });
    if (newPassword) {
      await getCollection().deleteMany(
        { kind: { $in: ["admin-session", "password-reset"] } },
        { session },
      );
    }
    updatedAccount = account;
  });
  return publicProfile(updatedAccount);
}

export async function createAdminSession() {
  const account = await readAccount();
  if (!account) throw new Error("Admin account is not configured.");
  const token = randomBytes(32).toString("hex");
  const csrfToken = randomBytes(32).toString("hex");
  const tokenDigest = tokenHash(token);
  await getCollection().insertOne({
    _id: `auth:session:${tokenDigest}`,
    kind: "admin-session",
    csrfHash: tokenHash(csrfToken),
    accountSalt: account.salt,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  return { token, csrfToken, maxAgeSeconds: SESSION_TTL_MS / 1000 };
}

export async function isAdminSessionValid(token) {
  if (typeof token !== "string" || !token) return false;
  const collection = getCollection();
  const session = await collection.findOne({
    _id: `auth:session:${tokenHash(token)}`,
    kind: "admin-session",
  });
  if (!session) return false;
  const account = await readAccount();
  if (
    session.expiresAt.getTime() <= Date.now()
    || !account
    || session.accountSalt !== account.salt
  ) {
    await collection.deleteOne({ _id: session._id });
    return false;
  }
  return true;
}

export async function isAdminCsrfTokenValid(sessionToken, csrfToken) {
  if (typeof sessionToken !== "string" || !sessionToken || typeof csrfToken !== "string") return false;
  const session = await getCollection().findOne({
    _id: `auth:session:${tokenHash(sessionToken)}`,
    kind: "admin-session",
  });
  return Boolean(
    session
    && session.expiresAt.getTime() > Date.now()
    && hashesMatch(Buffer.from(tokenHash(csrfToken), "hex"), session.csrfHash),
  );
}

export async function removeAdminSession(token) {
  if (!token) return;
  await getCollection().deleteOne({ _id: `auth:session:${tokenHash(token)}` });
}

export async function removeAllAdminSessions() {
  await getCollection().deleteMany({ kind: "admin-session" });
}

export async function getPublicAdminProfile() {
  return publicProfile(await readAccount());
}
