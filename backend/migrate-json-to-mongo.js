import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileTypeFromFile } from "file-type";
import {
  closeDb,
  connectDb,
  hasStoredSiteData,
  runDbTransaction,
  getDefaultDb,
  validateDbData,
  writeDb,
} from "./db.js";
import {
  assertAdminImportSafe,
  importAdminAccount,
  validateAdminImportAccount,
} from "./auth.js";
import { uploadMedia } from "./cloudinary.js";

function argumentsFrom(argv) {
  const options = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--apply" || argument === "--replace-state") {
      options.set(argument, true);
    } else if (argument.startsWith("--")) {
      options.set(argument, argv[index + 1]);
      index += 1;
    } else {
      throw new Error("Unexpected migration argument.");
    }
  }
  return options;
}

function oldUploadName(url) {
  if (typeof url !== "string" || !url.startsWith("/uploads/")) return "";
  const match = /^\/uploads\/([^/?#]+)$/.exec(url);
  if (!match || path.basename(match[1]) !== match[1]) {
    throw new Error("Source data contains an invalid local upload reference.");
  }
  return match[1];
}

function mediaReferences(data) {
  const references = [];
  const add = (record, urlKey, idKey, resourceTypeKey) => {
    const filename = oldUploadName(record?.[urlKey]);
    if (filename) references.push({ record, urlKey, idKey, resourceTypeKey, filename });
  };
  add(data.settings, "heroVideoUrl", "heroVideoCloudinaryPublicId", "heroVideoCloudinaryResourceType");
  add(data.settings, "ownerPhotoUrl", "ownerPhotoCloudinaryPublicId", "ownerPhotoCloudinaryResourceType");
  for (const category of data.categories || []) {
    add(category, "coverMediaUrl", "coverMediaCloudinaryPublicId", "coverMediaCloudinaryResourceType");
    for (const item of category.items || []) {
      add(item, "mediaUrl", "cloudinaryPublicId", "cloudinaryResourceType");
      for (const media of item.media || []) {
        add(media, "mediaUrl", "cloudinaryPublicId", "cloudinaryResourceType");
      }
    }
  }
  return references;
}

function assetPublicId(filename) {
  return `legacy_${createHash("sha256").update(filename).digest("hex").slice(0, 32)}`;
}

async function loadSource(sourceDbPath, sourceUploadsDir) {
  let data;
  try {
    data = JSON.parse(await fs.readFile(sourceDbPath, "utf8"));
  } catch (error) {
    throw new Error("The source JSON database could not be read or parsed.", { cause: error });
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("The source JSON database must contain an object.");
  }
  const defaults = getDefaultDb();
  if (data.settings === undefined) data.settings = defaults.settings;
  else if (!data.settings || typeof data.settings !== "object" || Array.isArray(data.settings)) {
    throw new Error("The source settings value is invalid.");
  }
  for (const key of ["categories", "reviews", "inquiries"]) {
    if (data[key] === undefined) data[key] = defaults[key];
    else if (!Array.isArray(data[key])) throw new Error(`The source ${key} value is invalid.`);
  }
  validateDbData(data);

  const references = mediaReferences(data);
  const filenames = Array.from(new Set(references.map((reference) => reference.filename)));
  const files = [];
  for (const filename of filenames) {
    const filePath = path.resolve(sourceUploadsDir, filename);
    if (path.dirname(filePath) !== path.resolve(sourceUploadsDir)) {
      throw new Error("A source media path escaped the upload directory.");
    }
    const stat = await fs.lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error("A referenced source upload is not a regular file.");
    }
    const type = await fileTypeFromFile(filePath);
    if (!type || !/^(image|video)\//.test(type.mime)) {
      throw new Error("A referenced source upload is missing or has an unsupported file type.");
    }
    files.push({ filename, filePath, mimeType: type.mime });
  }
  return { data, references, files };
}

export async function inspectJsonMigration({ sourceDbPath, sourceUploadsDir }) {
  if (!sourceDbPath || !sourceUploadsDir) {
    throw new Error("Both --source-db and --source-uploads paths are required.");
  }
  const source = await loadSource(path.resolve(sourceDbPath), path.resolve(sourceUploadsDir));
  return {
    data: source.data,
    references: source.references,
    files: source.files,
    summary: {
      settingsFields: Object.keys(source.data.settings).length,
      categories: source.data.categories.length,
      items: source.data.categories.reduce((total, category) => total + (category.items || []).length, 0),
      reviews: source.data.reviews.length,
      inquiries: source.data.inquiries.length,
      localMediaReferences: source.references.length,
      uniqueLocalMediaFiles: source.files.length,
    },
  };
}

export async function migrateJsonData({
  sourceDbPath,
  sourceUploadsDir,
  sourceAdminFile = "",
  replaceState = false,
  apply = false,
  uploader = uploadMedia,
}) {
  const plan = await inspectJsonMigration({ sourceDbPath, sourceUploadsDir });
  if (!apply) return plan.summary;

  let adminAccount;
  if (sourceAdminFile) {
    try {
      adminAccount = JSON.parse(await fs.readFile(path.resolve(sourceAdminFile), "utf8"));
    } catch (error) {
      throw new Error("The specified admin auth file could not be read or parsed.", { cause: error });
    }
    adminAccount = validateAdminImportAccount(adminAccount);
  }

  await connectDb();
  if (await hasStoredSiteData() && !replaceState) {
    throw new Error("MongoDB already contains site data; pass --replace-state only after verifying a backup.");
  }
  if (adminAccount) await assertAdminImportSafe(adminAccount);

  const uploads = new Map();
  for (const file of plan.files) {
    const uploaded = await uploader(
      { path: file.filePath, mimetype: file.mimeType },
      { publicId: assetPublicId(file.filename) },
    );
    uploads.set(file.filename, uploaded);
  }
  for (const reference of plan.references) {
    const uploaded = uploads.get(reference.filename);
    if (!uploaded) throw new Error("A source upload was not included in the migration plan.");
    reference.record[reference.urlKey] = uploaded.mediaUrl;
    reference.record[reference.idKey] = uploaded.publicId;
    reference.record[reference.resourceTypeKey] = uploaded.resourceType;
  }

  await runDbTransaction(async (session) => {
    await writeDb(plan.data, session);
    if (sourceAdminFile) await importAdminAccount(adminAccount, session);
  });
  return plan.summary;
}

async function main() {
  const options = argumentsFrom(process.argv.slice(2));
  const sourceDbPath = options.get("--source-db");
  const sourceUploadsDir = options.get("--source-uploads");
  const sourceAdminFile = options.get("--auth-file") || "";
  const apply = Boolean(options.get("--apply"));
  const replaceState = Boolean(options.get("--replace-state"));
  const summary = await migrateJsonData({
    sourceDbPath,
    sourceUploadsDir,
    sourceAdminFile,
    replaceState,
    apply,
  });
  console.log(`${apply ? "Migration complete" : "Dry run complete"}: ${JSON.stringify(summary)}`);
  if (!sourceAdminFile) console.log("Admin account import skipped; no auth file was supplied.");
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === path.resolve(import.meta.filename)) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Migration failed.");
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}
