const DB_NAME = "shubh_mangalam_media";
const STORE_NAME = "files";
const DB_VERSION = 1;

let dbPromise = null;
const urlCache = new Map();

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not supported."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open media DB."));
  });
  return dbPromise;
}

/**
 * Save a File or Blob in IndexedDB and return its generated media ID and type.
 * @param {File|Blob} file
 * @returns {Promise<{id: string, mediaType: "image"|"video"}>}
 */
export async function saveMediaFile(file) {
  const db = await openDb();
  const id = `med-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const mime = file.type || "";
  const mediaType = mime.startsWith("video/") ? "video" : "image";

  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put({
      id,
      blob: file,
      mediaType,
      mime,
      createdAt: Date.now(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Failed to store media file."));
  });

  return { id, mediaType };
}

/**
 * Retrieve a cached Object URL for a stored media ID.
 * @param {string} id
 * @returns {Promise<{url: string, mediaType: "image"|"video"}|null>}
 */
export async function getMediaRecord(id) {
  if (!id) return null;
  if (urlCache.has(id)) return urlCache.get(id);

  try {
    const db = await openDb();
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (!record || !record.blob) return null;
    const entry = {
      url: URL.createObjectURL(record.blob),
      mediaType: record.mediaType || "image",
    };
    urlCache.set(id, entry);
    return entry;
  } catch {
    return null;
  }
}

/**
 * Delete a media file from IndexedDB and revoke any cached Object URL.
 * @param {string} id
 */
export async function deleteMediaFile(id) {
  if (!id) return;
  const cached = urlCache.get(id);
  if (cached) {
    URL.revokeObjectURL(cached.url);
    urlCache.delete(id);
  }
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage cleanup errors
  }
}

/**
 * Clear all stored media blobs from IndexedDB.
 */
export async function clearAllMediaFiles() {
  urlCache.forEach((entry) => URL.revokeObjectURL(entry.url));
  urlCache.clear();
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage cleanup errors
  }
}
