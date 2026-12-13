import { randomUUID } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import { getCollection } from "./db.js";

let client = cloudinary;
let configured = false;

function configureFromEnvironment() {
  const value = process.env.CLOUDINARY_URL || "";
  if (!value) return;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("CLOUDINARY_URL must be a valid Cloudinary URL.");
  }
  if (url.protocol !== "cloudinary:" || !url.hostname || !url.username || !url.password) {
    throw new Error("CLOUDINARY_URL must include Cloudinary account credentials.");
  }
  client.config({
    cloud_name: url.hostname,
    api_key: decodeURIComponent(url.username),
    api_secret: decodeURIComponent(url.password),
    secure: true,
  });
  configured = true;
}

configureFromEnvironment();

export function isCloudinaryConfigured() {
  return configured;
}

export function configureCloudinaryForTests(testClient) {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Cloudinary test configuration is available only in test mode.");
  }
  client = testClient;
  configured = true;
}

export async function uploadMedia(file, { publicId } = {}) {
  if (!configured) {
    const error = new Error("Cloudinary media storage is not configured.");
    error.status = 503;
    throw error;
  }
  const resourceType = file.mimetype.startsWith("video/") ? "video" : "image";
  let result;
  try {
    result = await client.uploader.upload(file.path, {
      folder: "jk-decoration",
      resource_type: resourceType,
      ...(publicId
        ? { public_id: publicId, overwrite: true, unique_filename: false }
        : { unique_filename: true, use_filename: false }),
    });
  } catch {
    const error = new Error("Cloudinary media upload failed.");
    error.status = 502;
    throw error;
  }
  if (!result?.secure_url || !result?.public_id) {
    throw new Error("Cloudinary did not return a usable media asset.");
  }
  return {
    mediaUrl: result.secure_url,
    publicId: result.public_id,
    resourceType,
  };
}

export async function deleteCloudinaryMedia(publicId, resourceType = "image") {
  if (!publicId) return;
  if (!configured) {
    throw new Error("Cloudinary media storage is not configured.");
  }
  const result = await client.uploader.destroy(publicId, {
    invalidate: true,
    resource_type: resourceType,
  });
  if (!["ok", "not found"].includes(result?.result)) {
    throw new Error("Cloudinary did not confirm media deletion.");
  }
}

export async function deleteOrQueueCloudinaryMedia(publicId, resourceType = "image") {
  if (!publicId) return;
  try {
    await deleteCloudinaryMedia(publicId, resourceType);
  } catch (error) {
    await getCollection().insertOne({
      _id: `cloudinary-delete:${randomUUID()}`,
      kind: "cloudinary-delete",
      publicId,
      resourceType,
      attempts: 0,
      createdAt: new Date(),
    });
    console.error("Cloudinary deletion queued for retry.", {
      publicId,
      error: error instanceof Error ? error.name : "unknown error",
      status: error?.http_code || error?.status || 0,
    });
  }
}

export async function retryCloudinaryDeletions() {
  const collection = getCollection();
  const pending = (await collection.find({ kind: "cloudinary-delete" }).toArray()).slice(0, 25);
  for (const entry of pending) {
    try {
      await deleteCloudinaryMedia(entry.publicId, entry.resourceType);
      await collection.deleteOne({ _id: entry._id });
    } catch (error) {
      await collection.replaceOne(
        { _id: entry._id },
        { ...entry, attempts: (entry.attempts || 0) + 1, lastAttemptAt: new Date() },
      );
      console.error("Cloudinary deletion retry failed.", {
        publicId: entry.publicId,
        error: error instanceof Error ? error.name : "unknown error",
        status: error?.http_code || error?.status || 0,
      });
    }
  }
}
