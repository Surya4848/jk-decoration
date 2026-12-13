import assert from "node:assert/strict";
import { test } from "node:test";

process.env.NODE_ENV = "test";
delete process.env.MONGODB_URI;

const { closeDb, connectDb, getCollection } = await import("../db.js");
await connectDb();
const {
  configureCloudinaryForTests,
  deleteOrQueueCloudinaryMedia,
  retryCloudinaryDeletions,
  uploadMedia,
} = await import("../cloudinary.js");

test("Cloudinary stores video resource type and retries queued deletion safely", async (t) => {
  t.after(async () => closeDb());

  const deletionAttempts = [];
  configureCloudinaryForTests({
    config() {},
    uploader: {
      async upload(_file, options) {
        return { secure_url: "https://res.cloudinary.com/test/video/upload/id", public_id: "folder/video" };
      },
      async destroy(publicId, options) {
        deletionAttempts.push({ publicId, resourceType: options.resource_type });
        if (deletionAttempts.length === 1) throw new Error("temporary provider failure");
        return { result: "ok" };
      },
    },
  });

  const media = await uploadMedia({ path: "video.tmp", mimetype: "video/mp4" });
  assert.equal(media.resourceType, "video");
  assert.equal(media.publicId, "folder/video");

  await deleteOrQueueCloudinaryMedia(media.publicId, media.resourceType);
  assert.equal((await getCollection().find({ kind: "cloudinary-delete" }).toArray()).length, 1);
  await retryCloudinaryDeletions();
  assert.deepEqual(deletionAttempts, [
    { publicId: "folder/video", resourceType: "video" },
    { publicId: "folder/video", resourceType: "video" },
  ]);
  assert.equal((await getCollection().find({ kind: "cloudinary-delete" }).toArray()).length, 0);
});
