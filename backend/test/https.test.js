import assert from "node:assert/strict";
import net from "node:net";
import { once } from "node:events";
import { test } from "node:test";

process.env.NODE_ENV = "test";
delete process.env.MONGODB_URI;
const { closeDb, connectDb } = await import("../db.js");
await connectDb();
const { configureCloudinaryForTests } = await import("../cloudinary.js");
configureCloudinaryForTests({
  config() {},
  uploader: { upload: async () => ({}), destroy: async () => ({ result: "ok" }) },
});

process.env.NODE_ENV = "production";
const portProbe = net.createServer();
portProbe.listen(0, "127.0.0.1");
await once(portProbe, "listening");
const port = portProbe.address().port;
await new Promise((resolve, reject) => {
  portProbe.close((error) => (error ? reject(error) : resolve()));
});
process.env.PORT = String(port);
process.env.HOST = "127.0.0.1";
process.env.TRUST_PROXY = "loopback";
process.env.PUBLIC_ORIGIN = "https://example.test";
process.env.MONGODB_URI = "mongodb://test.invalid/decoration";
process.env.CLOUDINARY_URL = "cloudinary://test:test@test";
process.env.ADMIN_SETUP_KEY = "a".repeat(32);

const { listener } = await import("../server.js");

test("production backend rejects plain HTTP and emits HSTS behind trusted HTTPS proxy", async (t) => {
  if (!listener.listening) await once(listener, "listening");
  const url = `http://127.0.0.1:${port}/api/health`;
  t.after(async () => {
    await new Promise((resolve, reject) => {
      listener.close((error) => (error ? reject(error) : resolve()));
    });
    await closeDb();
  });

  const insecure = await fetch(url);
  assert.equal(insecure.status, 403);

  const forwardedHttps = await fetch(url, { headers: { "X-Forwarded-Proto": "https" } });
  assert.equal(forwardedHttps.status, 200);
  assert.match(forwardedHttps.headers.get("strict-transport-security"), /max-age=/);
});
