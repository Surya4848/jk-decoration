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
  isAdminCsrfTokenValid,
  isAdminSessionValid,
  isPasswordResetTokenValid,
  replaceAdminAccount,
  removeAdminSession,
  resetAdminPassword,
  updateAdminProfile,
} = await import("../auth.js");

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
