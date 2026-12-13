import fs from "node:fs";
import path from "node:path";

const isProduction = process.env.NODE_ENV === "production";
const configuredDataDir = process.env.DB_DIR || "";
if (isProduction && !configuredDataDir) {
  throw new Error("DB_DIR must point to the persistent disk mount in production.");
}
if (isProduction && !path.isAbsolute(configuredDataDir)) {
  throw new Error("DB_DIR must be an absolute path in production.");
}

export const DATA_DIR = path.resolve(
  configuredDataDir || path.join(import.meta.dirname, "data")
);
export const DB_PATH = path.resolve(process.env.DB_PATH || path.join(DATA_DIR, "db.json"));

export function isPathWithin(root, target) {
  const relativePath = path.relative(path.resolve(root), path.resolve(target));
  return relativePath === ""
    || (relativePath !== ".." && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath));
}

function decodeMountPath(value) {
  return value.replace(/\\([0-7]{3})/g, (_match, octal) => String.fromCharCode(parseInt(octal, 8)));
}

export function isMountPoint(mountInfoText, mountPath) {
  const expectedMountPath = path.resolve(mountPath);
  return String(mountInfoText).split(/\r?\n/).some((line) => {
    const mountPathField = line.split(" ")[4];
    return mountPathField && path.resolve(decodeMountPath(mountPathField)) === expectedMountPath;
  });
}

export function verifyPersistentDisk(diskRoot = DATA_DIR, mountInfoText) {
  const resolvedRoot = path.resolve(diskRoot);
  let stat;
  try {
    stat = fs.statSync(resolvedRoot);
  } catch (error) {
    throw new Error(`Persistent disk mount is unavailable at ${resolvedRoot}.`, { cause: error });
  }
  if (!stat.isDirectory()) {
    throw new Error(`Persistent disk mount is not a directory: ${resolvedRoot}.`);
  }

  if (process.platform === "linux" || mountInfoText !== undefined) {
    let mountInfo = mountInfoText;
    if (mountInfo === undefined) {
      try {
        mountInfo = fs.readFileSync("/proc/self/mountinfo", "utf8");
      } catch (error) {
        throw new Error("Could not verify the persistent disk mount.", { cause: error });
      }
    }
    if (!isMountPoint(mountInfo, resolvedRoot)) {
      throw new Error(`Configured DB_DIR is not a mounted disk: ${resolvedRoot}.`);
    }
  }

  try {
    fs.accessSync(resolvedRoot, fs.constants.R_OK | fs.constants.W_OK);
  } catch (error) {
    throw new Error(`Persistent disk mount is not readable and writable: ${resolvedRoot}.`, { cause: error });
  }
  return resolvedRoot;
}

export function ensurePersistentDirectory(directory, diskRoot = DATA_DIR, mountInfoText) {
  const resolvedRoot = verifyPersistentDisk(diskRoot, mountInfoText);
  const resolvedDirectory = path.resolve(directory);
  if (!isPathWithin(resolvedRoot, resolvedDirectory)) {
    throw new Error(`Storage directory must be inside the persistent disk: ${resolvedDirectory}.`);
  }

  if (resolvedDirectory !== resolvedRoot) {
    fs.mkdirSync(resolvedDirectory, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") fs.chmodSync(resolvedDirectory, 0o700);
  }
  fs.accessSync(resolvedDirectory, fs.constants.R_OK | fs.constants.W_OK);
  return resolvedDirectory;
}

export function ensurePrivateDirectory(directory) {
  const resolvedDirectory = path.resolve(directory);
  fs.mkdirSync(resolvedDirectory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") fs.chmodSync(resolvedDirectory, 0o700);
  return resolvedDirectory;
}
