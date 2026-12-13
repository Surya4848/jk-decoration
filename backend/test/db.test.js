import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "shubh-mangalam-db-"));
process.env.NODE_ENV = "test";
process.env.DB_DIR = path.join(tempDir, "data");
process.env.DB_PATH = path.join(process.env.DB_DIR, "db.json");
process.env.UPLOADS_DIR = path.join(tempDir, "uploads");

const { ensureStorage, readDb, writeDb } = await import("../db.js");

test("database writes are atomic, private, and fail closed on invalid JSON", (t) => {
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  ensureStorage();
  const initial = readDb();
  const updated = { ...initial, inquiries: [{ id: "inquiry-test" }] };
  writeDb(updated);
  assert.deepEqual(readDb().inquiries, [{ id: "inquiry-test" }]);
  assert.deepEqual(fs.readdirSync(process.env.DB_DIR), ["db.json"]);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(path.join(process.env.DB_DIR, "db.json")).mode & 0o777, 0o600);
  }

  fs.writeFileSync(path.join(process.env.DB_DIR, "db.json"), "{invalid", "utf8");
  assert.throws(readDb, /unreadable or contains invalid JSON/);
});
