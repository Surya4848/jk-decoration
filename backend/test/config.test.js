import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";

const backendDir = path.resolve(import.meta.dirname, "..");

function importConfig(overrides) {
  const env = { ...process.env, ...overrides };
  if (env.NODE_ENV === "production") {
    if (!("MONGODB_URI" in overrides)) env.MONGODB_URI = "mongodb://test.invalid/decoration";
    if (!("CLOUDINARY_URL" in overrides)) env.CLOUDINARY_URL = "cloudinary://test:test@test";
  }
  for (const key of ["TRUST_PROXY", "PUBLIC_ORIGIN", "TLS_KEY_PATH", "TLS_CERT_PATH", "ADMIN_SETUP_KEY"]) {
    if (!(key in overrides)) delete env[key];
  }
  return spawnSync(process.execPath, [
    "--input-type=module",
    "-e",
    'import("./config.js").then(({ config }) => console.log(JSON.stringify(config)))',
  ], {
    cwd: backendDir,
    env,
    encoding: "utf8",
  });
}

test("production config requires HTTPS and a strong setup key", () => {
  const insecure = importConfig({ NODE_ENV: "production", PORT: "3010" });
  assert.notEqual(insecure.status, 0);
  assert.match(insecure.stderr, /requires TLS_KEY_PATH\/TLS_CERT_PATH or a trusted HTTPS reverse proxy/);

  const invalidOrigin = importConfig({
    NODE_ENV: "production",
    PORT: "3010",
    TRUST_PROXY: "loopback",
    PUBLIC_ORIGIN: "http://example.test",
    ADMIN_SETUP_KEY: "a".repeat(32),
  });
  assert.notEqual(invalidOrigin.status, 0);
  assert.match(invalidOrigin.stderr, /must use HTTPS in production/);

  const secure = importConfig({
    NODE_ENV: "production",
    PORT: "3010",
    TRUST_PROXY: "loopback",
    PUBLIC_ORIGIN: "https://example.test",
    ADMIN_SETUP_KEY: "a".repeat(32),
  });
  assert.equal(secure.status, 0, secure.stderr);
});

test("invalid port and unsupported proxy values are rejected", () => {
  const invalidPort = importConfig({ NODE_ENV: "development", PORT: "70000" });
  assert.notEqual(invalidPort.status, 0);
  assert.match(invalidPort.stderr, /PORT must be an integer/);

  const invalidProxy = importConfig({ NODE_ENV: "development", PORT: "3010", TRUST_PROXY: "true" });
  assert.notEqual(invalidProxy.status, 0);
  assert.match(invalidProxy.stderr, /TRUST_PROXY must be a positive hop count/);
});

test("production defaults to an externally reachable host with a trusted proxy", () => {
  const production = importConfig({
    NODE_ENV: "production",
    PORT: "3010",
    TRUST_PROXY: "1",
    PUBLIC_ORIGIN: "https://jk-decoration.vercel.app",
    ADMIN_SETUP_KEY: "a".repeat(32),
  });
  assert.equal(production.status, 0, production.stderr);
  assert.equal(JSON.parse(production.stdout).host, "0.0.0.0");
});

test("production requires MongoDB and Cloudinary configuration", () => {
  const missingMongo = importConfig({
    NODE_ENV: "production",
    PORT: "3010",
    TRUST_PROXY: "1",
    PUBLIC_ORIGIN: "https://example.test",
    MONGODB_URI: "",
  });
  assert.notEqual(missingMongo.status, 0);
  assert.match(missingMongo.stderr, /MONGODB_URI must be configured/);

  const missingCloudinary = importConfig({
    NODE_ENV: "production",
    PORT: "3010",
    TRUST_PROXY: "1",
    PUBLIC_ORIGIN: "https://example.test",
    CLOUDINARY_URL: "",
  });
  assert.notEqual(missingCloudinary.status, 0);
  assert.match(missingCloudinary.stderr, /CLOUDINARY_URL must be configured/);
});
