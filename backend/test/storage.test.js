import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "shubh-mangalam-storage-"));
const diskRoot = path.join(tempDir, "mount");
fs.mkdirSync(diskRoot, { recursive: true });
if (process.platform !== "win32") fs.chmodSync(diskRoot, 0o755);
process.env.NODE_ENV = "production";
process.env.DB_DIR = diskRoot;
process.env.DB_PATH = path.join(diskRoot, "db.json");
delete process.env.UPLOADS_DIR;

const { ensureStorage, UPLOADS_DIR } = await import("../db.js");
const { ensurePersistentDirectory } = await import("../storage.js");

function mountInfoFor(mountPath) {
  const escapedPath = mountPath.replace(/\\/g, "\\134").replace(/ /g, "\\040");
  return `36 25 0:32 / ${escapedPath} rw - ext4 /dev/mock rw\n`;
}

test("production storage verifies the mount and only initializes paths inside it", (t) => {
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const initialMode = fs.statSync(diskRoot).mode & 0o777;
  assert.throws(
    () => ensureStorage({ mountInfoText: mountInfoFor(path.join(tempDir, "wrong-mount")) }),
    /Configured DB_DIR is not a mounted disk/
  );
  assert.equal(fs.existsSync(process.env.DB_PATH), false);
  assert.equal(fs.existsSync(UPLOADS_DIR), false);
  assert.equal(fs.statSync(diskRoot).mode & 0o777, initialMode);

  assert.throws(
    () => ensurePersistentDirectory(path.join(tempDir, "missing"), path.join(tempDir, "missing"), mountInfoFor(path.join(tempDir, "missing"))),
    /Persistent disk mount is unavailable/
  );
  assert.equal(fs.existsSync(path.join(tempDir, "missing")), false);

  ensureStorage({ mountInfoText: mountInfoFor(diskRoot) });
  assert.ok(fs.existsSync(process.env.DB_PATH));
  assert.ok(fs.statSync(UPLOADS_DIR).isDirectory());
  assert.equal(fs.statSync(diskRoot).mode & 0o777, initialMode);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(UPLOADS_DIR).mode & 0o777, 0o700);
  }
});
