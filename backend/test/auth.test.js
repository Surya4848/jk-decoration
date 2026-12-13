import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "shubh-mangalam-auth-"));
const backendDir = path.resolve(import.meta.dirname, "..");
process.env.NODE_ENV = "test";
process.env.DB_DIR = path.join(tempDir, "data");
process.env.ADMIN_AUTH_FILE = path.join(tempDir, "admin-auth.json");

const {
  authenticateAdmin,
  createAdminAccount,
  createAdminSession,
  createPasswordResetToken,
  hasAdminAccount,
  isAdminCsrfTokenValid,
  isAdminSessionValid,
  isPasswordResetTokenValid,
  replaceAdminAccount,
  removeAdminSession,
  resetAdminPassword,
  updateAdminProfile,
} = await import("../auth.js");

test("production requires an explicit absolute admin auth file path", () => {
  const dataDir = path.join(os.tmpdir(), "auth-test-data");
  const env = { NODE_ENV: "production", DB_DIR: dataDir };
  const missingPath = spawnSync(process.execPath, ["--input-type=module", "-e", 'import("./auth.js")'], {
    cwd: backendDir,
    env,
    encoding: "utf8",
  });
  assert.notEqual(missingPath.status, 0);
  assert.match(missingPath.stderr, /ADMIN_AUTH_FILE must point to a persistent file in production/);

  const relativePath = spawnSync(process.execPath, ["--input-type=module", "-e", 'import("./auth.js")'], {
    cwd: backendDir,
    env: { ...env, ADMIN_AUTH_FILE: "data/admin-auth.json" },
    encoding: "utf8",
  });
  assert.notEqual(relativePath.status, 0);
  assert.match(relativePath.stderr, /ADMIN_AUTH_FILE must be an absolute path in production/);

  const persistentPath = spawnSync(process.execPath, ["--input-type=module", "-e", 'import("./auth.js")'], {
    cwd: backendDir,
    env: { ...env, ADMIN_AUTH_FILE: path.join(dataDir, "admin-auth.json") },
    encoding: "utf8",
  });
  assert.equal(persistentPath.status, 0, persistentPath.stderr);
});

test("admin account setup, password changes, profile data, and sessions", async (t) => {
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  assert.equal(hasAdminAccount(), false);
  const profile = await createAdminAccount({
    name: "Wedding Admin",
    email: "Admin@Example.com",
    password: "A-strong-password-123",
  });
  assert.deepEqual(profile, { name: "Wedding Admin", email: "admin@example.com", logoDataUrl: "" });
  assert.equal(hasAdminAccount(), true);

  const storedAccount = JSON.parse(fs.readFileSync(process.env.ADMIN_AUTH_FILE, "utf8"));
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
    /Current password is incorrect/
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

  const session = createAdminSession();
  assert.equal(isAdminSessionValid(session.token), true);
  removeAdminSession(session.token);
  assert.equal(isAdminSessionValid(session.token), false);

  await assert.rejects(
    createAdminAccount({
      name: "Another Admin",
      email: "another@example.com",
      password: "Another-strong-password-123",
    }),
    /already exists/
  );

  const replacement = await replaceAdminAccount({
    name: "Replacement Admin",
    email: "replacement@example.com",
    password: "A-replacement-password-456",
  });
  assert.equal(replacement.email, "replacement@example.com");
  assert.equal(await authenticateAdmin("new@example.com", "A-new-strong-password-123"), null);
  assert.ok(await authenticateAdmin("replacement@example.com", "A-replacement-password-456"));

  const expiredToken = createPasswordResetToken("replacement@example.com");
  assert.ok(isPasswordResetTokenValid(expiredToken));
  assert.equal(isPasswordResetTokenValid(expiredToken, Date.now() + 16 * 60 * 1000), false);
  const resetToken = createPasswordResetToken("replacement@example.com");
  await resetAdminPassword(resetToken, "A-reset-password-789");
  assert.equal(await authenticateAdmin("replacement@example.com", "A-replacement-password-456"), null);
  assert.ok(await authenticateAdmin("replacement@example.com", "A-reset-password-789"));
  await assert.rejects(resetAdminPassword(resetToken, "A-second-reset-password-789"), /invalid or expired/);

  const csrfSession = createAdminSession();
  assert.equal(isAdminSessionValid(csrfSession.token), true);
  assert.equal(isAdminCsrfTokenValid(csrfSession.token, csrfSession.csrfToken), true);
  assert.equal(isAdminCsrfTokenValid(csrfSession.token, "incorrect-token"), false);
});
