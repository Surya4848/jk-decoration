import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "shubh-mangalam-proxy-origin-"));
const frontendOrigin = "https://jk-decoration.vercel.app";
process.env.NODE_ENV = "test";
process.env.PORT = "3001";
process.env.TRUST_PROXY = "1";
process.env.PUBLIC_ORIGIN = frontendOrigin;
process.env.ADMIN_SETUP_KEY = "";
process.env.ADMIN_AUTH_FILE = path.join(tempDir, "admin-auth.json");
process.env.DB_DIR = path.join(tempDir, "data");
process.env.UPLOADS_DIR = path.join(tempDir, "uploads");

const { app } = await import("../server.js");

test("login accepts the configured Vercel origin through Render and rejects other origins", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/auth/login`;
  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const forwardedHeaders = {
    "Content-Type": "application/json",
    "Sec-Fetch-Site": "same-origin",
    "X-Forwarded-Host": "jk-decoration.onrender.com",
    "X-Forwarded-Proto": "https",
  };
  const validOriginResponse = await fetch(endpoint, {
    method: "POST",
    headers: { ...forwardedHeaders, Origin: frontendOrigin },
    body: JSON.stringify({ email: "unknown@example.com", password: "incorrect-password" }),
  });
  assert.equal(validOriginResponse.status, 401);
  assert.equal((await validOriginResponse.json()).error, "Email or password is incorrect.");

  const untrustedOriginResponse = await fetch(endpoint, {
    method: "POST",
    headers: { ...forwardedHeaders, Origin: "https://attacker.example" },
    body: JSON.stringify({ email: "unknown@example.com", password: "incorrect-password" }),
  });
  assert.equal(untrustedOriginResponse.status, 403);
  assert.equal((await untrustedOriginResponse.json()).error, "Cross-origin requests are not allowed.");
});
