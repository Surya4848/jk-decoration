import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { test } from "node:test";

test("production backend rejects plain HTTP and emits HSTS behind trusted HTTPS proxy", async (t) => {
  const portProbe = net.createServer();
  portProbe.listen(0, "127.0.0.1");
  await once(portProbe, "listening");
  const port = portProbe.address().port;
  await new Promise((resolve, reject) => {
    portProbe.close((error) => (error ? reject(error) : resolve()));
  });

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "shubh-mangalam-https-"));
  const backendDir = path.resolve(import.meta.dirname, "..");
  const storageRoot = process.platform === "linux" ? "/dev/shm" : path.join(tempDir, "data");
  const storagePrefix = `smd-https-${path.basename(tempDir)}`;
  const databasePath = path.join(storageRoot, `${storagePrefix}-db.json`);
  const authFilePath = path.join(storageRoot, `${storagePrefix}-admin-auth.json`);
  const uploadsPath = path.join(storageRoot, `${storagePrefix}-uploads`);
  if (process.platform !== "linux") fs.mkdirSync(storageRoot, { recursive: true });
  const child = spawn(process.execPath, ["server.js"], {
    cwd: backendDir,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOST: "127.0.0.1",
      TRUST_PROXY: "loopback",
      PUBLIC_ORIGIN: "https://example.test",
      ADMIN_SETUP_KEY: "a".repeat(32),
      ADMIN_AUTH_FILE: authFilePath,
      DB_DIR: storageRoot,
      DB_PATH: databasePath,
      UPLOADS_DIR: uploadsPath,
      SMTP_HOST: "",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      SMTP_FROM: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, "exit");
    }
    if (process.platform === "linux") {
      for (const filePath of [databasePath, authFilePath]) {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      }
      fs.rmSync(uploadsPath, { recursive: true, force: true });
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Backend did not start in time.")), 5000);
    child.stdout.on("data", (chunk) => {
      if (chunk.toString().includes("Backend listening")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`Backend exited before listening (${code}).`)));
  });

  const url = `http://127.0.0.1:${port}/api/health`;
  const insecure = await fetch(url);
  assert.equal(insecure.status, 403);

  const forwardedHttps = await fetch(url, { headers: { "X-Forwarded-Proto": "https" } });
  assert.equal(forwardedHttps.status, 200);
  assert.match(forwardedHttps.headers.get("strict-transport-security"), /max-age=/);
});
