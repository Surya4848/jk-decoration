import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.NODE_ENV = "test";
delete process.env.MONGODB_URI;

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "jk-decoration-migration-"));
const uploadsDir = path.join(tempDir, "uploads");
const sourceDbPath = path.join(tempDir, "db.json");
await fs.mkdir(uploadsDir);
await fs.writeFile(
  path.join(uploadsDir, "sample.png"),
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r9sAAAAASUVORK5CYII=", "base64"),
);
await fs.writeFile(sourceDbPath, JSON.stringify({
  settings: { ownerPhotoUrl: "/uploads/sample.png" },
  categories: [{
    id: "cat-one",
    title: "Category",
    colors: [],
    coverMediaUrl: "",
    items: [{
      id: "item-one",
      name: "Item",
      mediaUrl: "/uploads/sample.png",
      media: [{ mediaUrl: "/uploads/sample.png", mediaType: "image" }],
    }],
  }],
  reviews: [],
  inquiries: [],
}));

const { closeDb, readDb } = await import("../db.js");
const { inspectJsonMigration, migrateJsonData } = await import("../migrate-json-to-mongo.js");

test("JSON migration is dry-runnable, deduplicates assets, and preserves references", async (t) => {
  t.after(async () => {
    await closeDb();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  const plan = await inspectJsonMigration({ sourceDbPath, sourceUploadsDir: uploadsDir });
  assert.equal(plan.summary.categories, 1);
  assert.equal(plan.summary.items, 1);
  assert.equal(plan.summary.localMediaReferences, 3);
  assert.equal(plan.summary.uniqueLocalMediaFiles, 1);
  assert.equal(plan.files.length, 1);

  const uploads = [];
  const summary = await migrateJsonData({
    sourceDbPath,
    sourceUploadsDir: uploadsDir,
    apply: true,
    uploader: async (_file, options) => {
      uploads.push(options.publicId);
      return {
        mediaUrl: `https://res.cloudinary.com/test/image/upload/${options.publicId}.png`,
        publicId: options.publicId,
        resourceType: "image",
      };
    },
  });
  assert.deepEqual(summary, plan.summary);
  assert.equal(uploads.length, 1);
  assert.match(uploads[0], /^legacy_[a-f0-9]{32}$/);

  const migrated = await readDb();
  assert.match(migrated.settings.ownerPhotoUrl, /^https:\/\/res\.cloudinary\.com\//);
  assert.equal(migrated.settings.ownerPhotoCloudinaryPublicId, uploads[0]);
  assert.equal(migrated.categories[0].items[0].mediaUrl, migrated.categories[0].items[0].media[0].mediaUrl);
  assert.equal(migrated.categories[0].items[0].cloudinaryPublicId, uploads[0]);
  assert.equal(migrated.categories[0].items[0].media[0].cloudinaryPublicId, uploads[0]);
  assert.equal((await fs.readFile(sourceDbPath, "utf8")).includes("/uploads/sample.png"), true);
  assert.equal((await fs.stat(path.join(uploadsDir, "sample.png"))).isFile(), true);
});
