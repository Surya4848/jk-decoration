import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

process.env.NODE_ENV = "test";
delete process.env.MONGODB_URI;

const { closeDb, connectDb, getCollection } = await import("../db.js");
await connectDb();
const {
  authenticateAdmin,
  createAdminAccount,
  createAdminSession,
  createPasswordResetToken,
  hasAdminAccount,
  importAdminAccount,
  importAdminAccountIfAbsent,
  isAdminCsrfTokenValid,
  isAdminSessionValid,
  isPasswordResetTokenValid,
  replaceAdminAccount,
  removeAdminSession,
  resetAdminPassword,
  updateAdminProfile,
} = await import("../auth.js");
const { sanitizeImportError } = await import("../import-admin-account.js");

test("production MongoDB configuration is mandatory", () => {
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", 'import("./config.js")'],
    {
      cwd: new URL("..", import.meta.url),
      env: { ...process.env, NODE_ENV: "production", MONGODB_URI: "", CLOUDINARY_URL: "" },
      encoding: "utf8",
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /MONGODB_URI must be configured in production/);
});

test("admin setup, login, reset, profile, and sessions use MongoDB", async (t) => {
  t.after(async () => closeDb());

  assert.equal(await hasAdminAccount(), false);
  const profile = await createAdminAccount({
    name: "Wedding Admin",
    email: "Admin@Example.com",
    password: "A-strong-password-123",
  });
  assert.deepEqual(profile, { name: "Wedding Admin", email: "admin@example.com", logoDataUrl: "" });
  assert.equal(await hasAdminAccount(), true);

  const storedAccount = await getCollection().findOne({ _id: "auth:account" });
  assert.equal(storedAccount.passwordHash.includes("A-strong-password-123"), false);
  assert.ok(await authenticateAdmin("ADMIN@example.com", "A-strong-password-123"));
  assert.equal(await authenticateAdmin("admin@example.com", "incorrect-password"), null);

  await assert.rejects(
    updateAdminProfile({
      name: "New Name",
      email: "new@example.com",
      currentPassword: "wrong-current-password",
      newPassword: "A-new-strong-password-123",
    }),
    /Current password is incorrect/,
  );

  const updated = await updateAdminProfile({
    name: "New Name",
    email: "new@example.com",
    currentPassword: "A-strong-password-123",
    newPassword: "A-new-strong-password-123",
    logoDataUrl: "data:image/png;base64,iVBORw0KGgo=",
  });
  assert.equal(updated.name, "New Name");
  assert.equal(updated.email, "new@example.com");
  assert.equal(updated.logoDataUrl, "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(await authenticateAdmin("new@example.com", "A-strong-password-123"), null);
  assert.ok(await authenticateAdmin("new@example.com", "A-new-strong-password-123"));

  const session = await createAdminSession();
  assert.equal(await isAdminSessionValid(session.token), true);
  assert.equal(await isAdminCsrfTokenValid(session.token, session.csrfToken), true);
  assert.equal(await isAdminCsrfTokenValid(session.token, "incorrect-token"), false);
  await removeAdminSession(session.token);
  assert.equal(await isAdminSessionValid(session.token), false);

  const resetToken = await createPasswordResetToken("new@example.com");
  assert.ok(await isPasswordResetTokenValid(resetToken));
  assert.equal(await isPasswordResetTokenValid(resetToken, Date.now() + 16 * 60 * 1000), false);
  const liveResetToken = await createPasswordResetToken("new@example.com");
  await resetAdminPassword(liveResetToken, "A-reset-password-789");
  assert.equal(await authenticateAdmin("new@example.com", "A-new-strong-password-123"), null);
  assert.ok(await authenticateAdmin("new@example.com", "A-reset-password-789"));
  await assert.rejects(resetAdminPassword(liveResetToken, "A-second-reset-password-789"), /invalid or expired/);

  await assert.rejects(
    createAdminAccount({
      name: "Another Admin",
      email: "another@example.com",
      password: "Another-strong-password-123",
    }),
    /already exists/,
  );

  const replacement = await replaceAdminAccount({
    name: "Replacement Admin",
    email: "replacement@example.com",
    password: "A-replacement-password-456",
  });
  assert.equal(replacement.email, "replacement@example.com");
  assert.equal(await authenticateAdmin("new@example.com", "A-reset-password-789"), null);
  assert.ok(await authenticateAdmin("replacement@example.com", "A-replacement-password-456"));

  const imported = await getCollection().findOne({ _id: "auth:account" });
  assert.deepEqual(await importAdminAccount(imported), {
    name: "Replacement Admin",
    email: "replacement@example.com",
    logoDataUrl: "",
  });
  await assert.rejects(
    importAdminAccount({ ...imported, email: "other@example.com" }),
    /refusing to overwrite/,
  );
});

test("admin-only import preserves legacy credentials and refuses overwrites", async (t) => {
  await closeDb();
  await connectDb();
  t.after(async () => closeDb());

  const source = {
    name: "Legacy Admin",
    email: "legacy@example.com",
    salt: "a".repeat(32),
    passwordHash: "b".repeat(128),
    logoDataUrl: "",
    createdAt: "2025-01-01T00:00:00.000Z",
  };
  await assert.rejects(
    importAdminAccountIfAbsent({ ...source, email: " Legacy@example.com " }),
    /must already be normalized/,
  );
  assert.equal(await hasAdminAccount(), false);

  await importAdminAccountIfAbsent(source);
  const stored = await getCollection().findOne({ _id: "auth:account" });
  assert.equal(stored._id, "auth:account");
  assert.equal(stored.kind, "admin-account");
  assert.equal(stored.email, source.email);
  assert.equal(stored.salt, source.salt);
  assert.equal(stored.passwordHash, source.passwordHash);
  assert.deepEqual(await getCollection().find({}).toArray(), [stored]);

  await assert.rejects(
    importAdminAccountIfAbsent({ ...source, passwordHash: "c".repeat(128) }),
    /already exists; refusing to overwrite/,
  );
  assert.deepEqual(await getCollection().findOne({ _id: "auth:account" }), stored);
});

test("admin import errors retain diagnostics while redacting sensitive values", () => {
  const uri = "mongodb+srv://db-user:db-password@cluster.example/decoration";
  const salt = "a".repeat(32);
  const passwordHash = "b".repeat(128);
  const error = new Error(`Failed for ${uri}; salt=${salt}; passwordHash=${passwordHash}; email admin@example.com`);
  error.code = "ERR_TEST";

  const diagnostic = sanitizeImportError(error);
  assert.equal(diagnostic.name, "Error");
  assert.equal(diagnostic.code, "ERR_TEST");
  assert.match(diagnostic.message, /MongoDB URI redacted/);
  assert.doesNotMatch(diagnostic.message, /db-password|cluster\.example|admin@example\.com/);
  assert.doesNotMatch(diagnostic.message, new RegExp(salt));
  assert.doesNotMatch(diagnostic.message, new RegExp(passwordHash));
});
