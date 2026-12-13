import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "jk-decoration-mongo-only-"));
process.env.NODE_ENV = "test";
delete process.env.MONGODB_URI;
process.env.DB_DIR = tempDir;
process.env.DB_PATH = path.join(tempDir, "db.json");

const { closeDb, connectDb, readDb } = await import("../db.js");
await connectDb();

test("website state no longer initializes or falls back to local JSON files", async (t) => {
  t.after(async () => {
    await closeDb();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  assert.ok((await readDb()).categories.length > 0);
  assert.equal(fs.existsSync(process.env.DB_PATH), false);
  assert.deepEqual(fs.readdirSync(tempDir), []);
});
